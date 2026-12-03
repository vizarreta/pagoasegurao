import { rpc, StrKey, xdr, Account, TransactionBuilder, Operation, Networks, scValToNative } from '@stellar/stellar-sdk';
import { CONTRACT_ERROR_MAP, parseContractError } from './_errors.js';

export { CONTRACT_ERROR_MAP, parseContractError };

// Public testnet deployment defaults for tPEN (Peruvian Soles test asset — never secrets)
export const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const DEFAULT_CONTRACT_ID = 'CDM5ZV7D2WSFK2D452KOB26FSURACWVCM4E7ZSWWBAC6LQ7DU6YHQR4J';
export const DEFAULT_TOKEN_CONTRACT_ID = 'CDSWIWMX6CCOAGJSLEYFKTNN2BPWI3OKF3CFGZQBOSTAJ2FIGJHFDLWK';
export const DEFAULT_TOKEN_ISSUER = 'GD623ITJWCKKW273MPHDQPL7AAKKLS7COUSGRXDSP7UWTIOPEMQL3GIV';
export const DEFAULT_RELAYER_PUBLIC = 'GCNR7PQ3X7ELNJWAYTRD5BFZ7C77Y2YAQ3NRAO7UBPG7ESXGOHJL7UGG';
export const ASSET_CODE = 'tPEN';
export const ASSET_SYMBOL = 'S/';

export function getConfig() {
  return {
    rpcUrl: process.env.STELLAR_RPC_URL || DEFAULT_RPC_URL,
    horizonUrl: process.env.STELLAR_HORIZON_URL || DEFAULT_HORIZON_URL,
    networkPassphrase: process.env.STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET,
    assetCode: process.env.ASSET_CODE || ASSET_CODE,
    contractId: process.env.CONTRACT_ID || DEFAULT_CONTRACT_ID,
    tokenContractId: process.env.TOKEN_CONTRACT_ID || DEFAULT_TOKEN_CONTRACT_ID,
    tokenIssuer: process.env.TOKEN_ISSUER || DEFAULT_TOKEN_ISSUER,
    relayerSecret: process.env.RELAYER_SECRET || '',
    issuerSecret: process.env.ISSUER_SECRET || '',
  };
}

export interface HorizonBalances {
  exists: boolean;
  xlm: string;
  balance: string;
  hasTrustline: boolean;
}

export async function fetchHorizonBalances(
  accountPubKey: string,
  issuerPubKey: string,
  horizonUrl = DEFAULT_HORIZON_URL,
  assetCode = ASSET_CODE,
  propagateFailure = false
): Promise<HorizonBalances> {
  try {
    const res = await fetch(`${horizonUrl}/accounts/${accountPubKey}`, { signal: AbortSignal.timeout(2500) });
    if (res.status === 404) {
      return { exists: false, xlm: '0', balance: '0', hasTrustline: false };
    }
    if (!res.ok) {
      throw new Error(`Horizon HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      balances: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }>;
    };
    const native = data.balances.find((b) => b.asset_type === 'native');
    const token = data.balances.find((b) => b.asset_code === assetCode && b.asset_issuer === issuerPubKey);
    return {
      exists: true,
      xlm: native ? native.balance : '0',
      balance: token ? token.balance : '0',
      hasTrustline: Boolean(token),
    };
  } catch (error: unknown) {
    if (propagateFailure) throw error;
    return { exists: false, xlm: '0', balance: '0', hasTrustline: false };
  }
}

export async function waitForTransaction(
  server: rpc.Server,
  hash: string,
  maxAttempts = 6,
  delayMs = 1000
): Promise<{ status: 'SUCCESS' | 'FAILED'; hash: string; returnValue?: xdr.ScVal }> {
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, delayMs));
    const txStatus = await server.getTransaction(hash);
    if (txStatus.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { status: 'SUCCESS', hash, returnValue: txStatus.returnValue };
    }
    if (txStatus.status === rpc.Api.GetTransactionStatus.FAILED) {
      return { status: 'FAILED', hash };
    }
  }
  throw new Error(`Tiempo agotado esperando confirmación en Stellar Testnet (tx: ${hash})`);
}

export async function checkIsRedeemedOnChain(
  server: rpc.Server,
  contractId: string,
  signerStrKey: string,
  nonce: bigint,
  sourcePubKey = DEFAULT_RELAYER_PUBLIC
): Promise<boolean> {
  try {
    const signerBytes = StrKey.decodeEd25519PublicKey(signerStrKey);
    const dummyAcc = new Account(sourcePubKey, '0');
    const tx = new TransactionBuilder(dummyAcc, {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: contractId,
          function: 'is_redeemed',
          args: [
            xdr.ScVal.scvBytes(signerBytes),
            xdr.ScVal.scvU64(xdr.Uint64.fromString(nonce.toString())),
          ],
        })
      )
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
      return Boolean(scValToNative(sim.result.retval));
    }
    return false;
  } catch {
    return false;
  }
}
