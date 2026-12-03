import { randomUUID } from 'node:crypto';
import { VercelRequest, VercelResponse } from '@vercel/node';
import {
  Keypair,
  Address,
  TransactionBuilder,
  Operation,
  rpc,
  xdr,
  StrKey,
  nativeToScVal,
} from '@stellar/stellar-sdk';
import {
  getConfig,
  parseContractError,
  fetchHorizonBalances,
  waitForTransaction,
  checkIsRedeemedOnChain,
} from './_config.js';

async function withRpcRetry<T>(fn: () => Promise<T>, maxRetries = 2, delayMs = 300): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /fetch|network|timeout|ECONNRESET|ETIMEDOUT|502|503|504|429|TRY_AGAIN_LATER/i.test(msg);
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
    }
  }
  throw lastErr;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Método no permitido' });
  }

  const requestId = randomUUID();
  let stage = 'validation';
  let transactionHash: string | undefined;
  res.setHeader('X-Request-Id', requestId);
  try {
    const config = getConfig();
    if (!config.relayerSecret) {
      return res.status(500).json({
        ok: false,
        error: 'El relayer no tiene configurada la variable RELAYER_SECRET en el servidor.',
      });
    }

    const { voucher, signature } = (req.body || {}) as {
      voucher?: {
        signer: string;
        merchant: string;
        amount: string;
        nonce: string;
        expiry: string;
      };
      signature?: string;
    };

    if (!voucher || !signature) {
      return res.status(400).json({ ok: false, error: 'Faltan los datos del vale o la firma criptográfica.' });
    }

    if (typeof voucher.signer !== 'string' || !StrKey.isValidEd25519PublicKey(voucher.signer)) {
      return res.status(400).json({ ok: false, error: 'Clave pública del cliente inválida.' });
    }
    if (typeof voucher.merchant !== 'string' || !StrKey.isValidEd25519PublicKey(voucher.merchant)) {
      return res.status(400).json({ ok: false, error: 'Dirección del comercio inválida.' });
    }
    if (typeof signature !== 'string' || !/^[0-9a-fA-F]{128}$/.test(signature)) {
      return res.status(400).json({ ok: false, error: 'Formato de firma Ed25519 inválido (se esperan 64 bytes hex).' });
    }

    const isDecimal = (value: unknown): value is string =>
      typeof value === 'string' && /^[0-9]{1,39}$/.test(value);
    if (!isDecimal(voucher.amount) || !isDecimal(voucher.nonce) || !isDecimal(voucher.expiry)) {
      return res.status(400).json({ ok: false, error: 'Usa cadenas decimales para monto, nonce y vencimiento.' });
    }

    const amountBig = BigInt(voucher.amount);
    const nonceBig = BigInt(voucher.nonce);
    const expiryBig = BigInt(voucher.expiry);
    if (amountBig <= 0n || amountBig >= (1n << 127n) ||
        nonceBig >= (1n << 64n) || expiryBig >= (1n << 64n)) {
      return res.status(400).json({ ok: false, error: 'Vale fuera de los rangos permitidos.' });
    }

    const relayerKp = Keypair.fromSecret(config.relayerSecret);
    const server = new rpc.Server(config.rpcUrl);

    // Idempotency check: inspect if already redeemed on-chain
    stage = 'check_redeemed';
    const alreadyRedeemed = await checkIsRedeemedOnChain(
      server,
      config.contractId,
      voucher.signer,
      nonceBig,
      relayerKp.publicKey()
    );
    if (alreadyRedeemed) {
      return res.status(409).json({
        ok: false,
        code: 1,
        alreadyRedeemed: true,
        error: 'Este vale ya fue liquidado anteriormente en Stellar (doble canje evitado).',
      });
    }

    // Verify merchant account exists and has tPEN trustline before submitting
    stage = 'horizon';
    const merchantInfo = await fetchHorizonBalances(
      voucher.merchant,
      config.tokenIssuer,
      config.horizonUrl,
      config.assetCode,
      true
    ).catch(() => null);
    if (merchantInfo === null) {
      console.warn({ requestId, stage, code: 'horizon_unavailable' });
      return res.status(503).json({ ok: false, requestId, error: 'No pudimos consultar la cuenta. El vale sigue pendiente.' });
    }
    if (!merchantInfo.exists) {
      return res.status(400).json({
        ok: false,
        error: 'La cuenta del comercio todavía no existe en Stellar Testnet. Actívala en el botón "Activar cuenta de comercio".',
      });
    }
    if (!merchantInfo.hasTrustline) {
      return res.status(400).json({
        ok: false,
        error: `La cuenta del comercio aún no activó Soles de prueba (${config.assetCode}). Actívala en el Modo Comercio y vuelve a sincronizar.`,
      });
    }

    // Build Soroban Voucher struct ScVal (alphabetical keys required by Soroban)
    const signerBytes = StrKey.decodeEd25519PublicKey(voucher.signer);
    const voucherScVal = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('amount'),
        val: nativeToScVal(amountBig, { type: 'i128' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('expiry'),
        val: nativeToScVal(expiryBig, { type: 'u64' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('merchant'),
        val: Address.fromString(voucher.merchant).toScVal(),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('nonce'),
        val: nativeToScVal(nonceBig, { type: 'u64' }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('signer'),
        val: xdr.ScVal.scvBytes(signerBytes),
      }),
    ]);

    const sigBytes = Buffer.from(signature, 'hex');
    const redeemOp = Operation.invokeContractFunction({
      contract: config.contractId,
      function: 'redeem',
      args: [voucherScVal, xdr.ScVal.scvBytes(sigBytes)],
    });

    stage = 'prepare';
    const relayerAccount = await withRpcRetry(() => server.getAccount(relayerKp.publicKey()));
    // Note: base fee is just an initial ceiling; server.prepareTransaction replaces it dynamically with Soroban resource fee.
    const tx = new TransactionBuilder(relayerAccount, {
      fee: '100000',
      networkPassphrase: config.networkPassphrase,
    })
      .addOperation(redeemOp)
      .setTimeout(60)
      .build();

    const simRes = await withRpcRetry(() => server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(simRes)) {
      const parsed = parseContractError(simRes.error || '');
      const status = parsed.code === 1 ? 409 : 400;
      return res.status(status).json({
        ok: false,
        code: parsed.code,
        alreadyRedeemed: parsed.code === 1,
        error: parsed.message,
        details: simRes.error,
      });
    }

    const prepared = await withRpcRetry(() => server.prepareTransaction(tx));
    prepared.sign(relayerKp);
    transactionHash = Buffer.from(prepared.hash()).toString('hex');
    const submissionExpiresAt = Number(tx.timeBounds?.maxTime ?? 0);
    const pending = () => res.status(202).json({
      ok: true, hash: transactionHash, status: 'PENDING', submissionExpiresAt,
    });
    stage = 'submit';
    const sendRes = await withRpcRetry(() => server.sendTransaction(prepared)).catch(() => null);
    if (!sendRes || sendRes.status === 'TRY_AGAIN_LATER') {
      console.warn({ requestId, stage, hash: transactionHash, code: sendRes?.status ?? 'submission_unknown' });
      return pending();
    }
    if (sendRes.status === 'ERROR') {
      console.warn({ requestId, stage, hash: transactionHash, code: sendRes.status });
      return res.status(502).json({
        ok: false,
        error: 'Stellar Testnet rechazó el envío de la transacción. Intenta nuevamente.',
        details: sendRes.errorResult?.toXDR('base64'),
      });
    }

    stage = 'confirm';
    let finalTx: Awaited<ReturnType<typeof waitForTransaction>>;
    try {
      finalTx = await waitForTransaction(server, transactionHash, 2, 700);
    } catch {
      return pending();
    }

    if (finalTx.status !== 'SUCCESS') {
      console.warn({ requestId, stage, hash: transactionHash, code: finalTx.status });
      return res.status(400).json({
        ok: false,
        hash: sendRes.hash,
        error: 'La transacción falló al ejecutarse en Stellar Testnet.',
      });
    }

    return res.status(200).json({
      ok: true,
      hash: sendRes.hash,
      status: 'SUCCESS',
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sendRes.hash}`,
      sponsoredBy: relayerKp.publicKey(),
    });
  } catch (error: unknown) {
    console.error({ requestId, stage, hash: transactionHash, code: error instanceof Error ? error.name : 'unknown' });
    return res.status(500).json({
      ok: false,
      requestId,
      error: 'No pudimos procesar el cobro en Stellar Testnet.',
    });
  }
}
