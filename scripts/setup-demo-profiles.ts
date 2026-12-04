import {
  Keypair,
  Asset,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  StrKey,
  Address,
  nativeToScVal,
  scValToNative,
  xdr,
  Account,
} from '@stellar/stellar-sdk';
import fs from 'node:fs';
import path from 'node:path';
import { formatStroops } from '../app/src/lib/stellar';

const REPO_DIR = process.cwd();
const ENV_PATH = path.join(REPO_DIR, '.env');
const DEPLOYMENT_PATH = path.join(REPO_DIR, 'deployments', 'testnet.json');
const PUBLIC_DEPLOYMENT_PATH = path.join(REPO_DIR, 'app', 'public', 'deployments', 'testnet.json');

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const RPC_URL = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = Networks.TESTNET;
const ASSET_CODE = 'tPEN';

const VAULT_AMOUNT_STROOPS = 1_000_000_000n; // S/ 100.00
const MAX_PER_VOUCHER_STROOPS = 500_000_000n; // S/ 50.00
const VAULT_DURATION_SEC = 7 * 24 * 3600; // 7 days
const INITIAL_MINT_AMOUNT = '200.0000000'; // S/ 200.00 total (S/ 100 vault + S/ 100 wallet)

function parseEnvFile(filePath: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!fs.existsSync(filePath)) return map;
  for (const raw of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq > 0) {
      map.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
    }
  }
  return map;
}

function upsertEnvKeys(filePath: string, updates: Record<string, string>): void {
  const existingLines = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
    : [];
  const updatedKeys = new Set<string>();
  const nextLines = existingLines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eq = trimmed.indexOf('=');
    if (eq < 1) return line;
    const key = trimmed.slice(0, eq).trim();
    if (key in updates) {
      updatedKeys.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  for (const [k, v] of Object.entries(updates)) {
    if (!updatedKeys.has(k)) {
      nextLines.push(`${k}=${v}`);
    }
  }

  fs.writeFileSync(filePath, `${nextLines.filter((l, idx, arr) => !(idx === arr.length - 1 && l === '')).join('\n')}\n`, 'utf8');
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function getHorizonState(pubKey: string, issuerPubKey: string): Promise<{ exists: boolean; hasTrustline: boolean; balance: string }> {
  const res = await fetch(`${HORIZON_URL}/accounts/${pubKey}`);
  if (res.status === 404) {
    return { exists: false, hasTrustline: false, balance: '0' };
  }
  if (!res.ok) {
    throw new Error(`Horizon HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    balances: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }>;
  };
  const tok = data.balances.find((b) => b.asset_code === ASSET_CODE && b.asset_issuer === issuerPubKey);
  return {
    exists: true,
    hasTrustline: Boolean(tok),
    balance: tok ? tok.balance : '0',
  };
}

async function ensureFriendbot(pubKey: string, label: string, issuerPubKey: string): Promise<void> {
  const state = await getHorizonState(pubKey, issuerPubKey);
  if (state.exists) {
    console.log(`✓ ${label} (${pubKey}) ya existe en Horizon.`);
    return;
  }
  console.log(`Fondeando ${label} (${pubKey}) con Friendbot...`);
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(`https://friendbot.stellar.org?addr=${pubKey}`);
    if (res.ok || res.status === 400) {
      for (let i = 0; i < 6; i++) {
        await sleep(1500);
        const check = await getHorizonState(pubKey, issuerPubKey);
        if (check.exists) {
          console.log(`✓ ${label} fondeada con XLM.`);
          return;
        }
      }
    }
    await sleep(2000);
  }
  throw new Error(`No se pudo fondear ${label} (${pubKey}) con Friendbot.`);
}

async function waitForTx(server: rpc.Server, hash: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    await sleep(1500);
    const st = await server.getTransaction(hash);
    if (st.status === rpc.Api.GetTransactionStatus.SUCCESS) return hash;
    if (st.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Tx ${hash} falló en Stellar Testnet.`);
    }
  }
  throw new Error(`Timeout esperando tx ${hash}`);
}

async function ensureTrustline(server: rpc.Server, kp: Keypair, issuerPubKey: string, label: string): Promise<void> {
  const state = await getHorizonState(kp.publicKey(), issuerPubKey);
  if (state.hasTrustline) {
    console.log(`✓ ${label} ya tiene trustline ${ASSET_CODE}.`);
    return;
  }
  const acc = await server.getAccount(kp.publicKey());
  const asset = new Asset(ASSET_CODE, issuerPubKey);
  const tx = new TransactionBuilder(acc, {
    fee: '10000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.changeTrust({ asset, limit: '1000000' }))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  const send = await server.sendTransaction(tx);
  if (send.status === 'ERROR') {
    throw new Error(`Error creando trustline para ${label}`);
  }
  await waitForTx(server, send.hash);
  console.log(`✓ Trustline ${ASSET_CODE} creada para ${label} (tx: ${send.hash}).`);
}

async function readOnChainVault(
  server: rpc.Server,
  contractId: string,
  signerPubKey: string
): Promise<{ exists: boolean; balance: bigint; expiresAt: number; maxPerVoucher: bigint }> {
  const signerBytes = StrKey.decodeEd25519PublicKey(signerPubKey);
  const dummy = new Account(signerPubKey, '0');
  const tx = new TransactionBuilder(dummy, {
    fee: '100',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: 'get_vault',
        args: [xdr.ScVal.scvBytes(Buffer.from(signerBytes))],
      })
    )
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    return { exists: false, balance: 0n, expiresAt: 0, maxPerVoucher: 0n };
  }
  const decoded = scValToNative(sim.result.retval) as {
    owner?: string;
    balance?: bigint | string | number;
    expires_at?: bigint | number;
    max_per_voucher?: bigint | string | number;
  } | null;
  if (!decoded || typeof decoded !== 'object' || !decoded.owner) {
    return { exists: false, balance: 0n, expiresAt: 0, maxPerVoucher: 0n };
  }
  return {
    exists: true,
    balance: BigInt(decoded.balance ?? 0),
    expiresAt: Number(decoded.expires_at ?? 0),
    maxPerVoucher: BigInt(decoded.max_per_voucher ?? 0),
  };
}

async function mintSolesFromIssuer(
  server: rpc.Server,
  issuerKp: Keypair,
  destPubKey: string,
  amountDecimal: string,
  label: string
): Promise<string> {
  const issuerAcc = await server.getAccount(issuerKp.publicKey());
  const asset = new Asset(ASSET_CODE, issuerKp.publicKey());
  const tx = new TransactionBuilder(issuerAcc, {
    fee: '10000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.payment({
        destination: destPubKey,
        asset,
        amount: amountDecimal,
      })
    )
    .setTimeout(60)
    .build();
  tx.sign(issuerKp);
  const send = await server.sendTransaction(tx);
  if (send.status === 'ERROR') {
    throw new Error(`Error emitiendo ${ASSET_CODE} para ${label}`);
  }
  await waitForTx(server, send.hash);
  console.log(`✓ Emitidos S/ ${amountDecimal} tPEN para ${label} (tx: ${send.hash}).`);
  return send.hash;
}

async function openClientVault(
  server: rpc.Server,
  contractId: string,
  clientKp: Keypair,
  label: string
): Promise<{ txHash: string; expiresAt: number }> {
  const expiresAt = Math.floor(Date.now() / 1000) + VAULT_DURATION_SEC;
  const signerBytes = StrKey.decodeEd25519PublicKey(clientKp.publicKey());
  const acc = await server.getAccount(clientKp.publicKey());
  const tx = new TransactionBuilder(acc, {
    fee: '100000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: 'open_vault',
        args: [
          Address.fromString(clientKp.publicKey()).toScVal(),
          xdr.ScVal.scvBytes(Buffer.from(signerBytes)),
          nativeToScVal(VAULT_AMOUNT_STROOPS, { type: 'i128' }),
          nativeToScVal(BigInt(expiresAt), { type: 'u64' }),
          nativeToScVal(MAX_PER_VOUCHER_STROOPS, { type: 'i128' }),
        ],
      })
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(clientKp);
  const send = await server.sendTransaction(prepared);
  if (send.status === 'ERROR') {
    throw new Error(`Error abriendo bóveda para ${label}`);
  }
  const hash = await waitForTx(server, send.hash);
  console.log(`✓ Bóveda Soroban abierta para ${label}: S/ ${formatStroops(VAULT_AMOUNT_STROOPS)} (tx: ${hash})`);
  return { txHash: hash, expiresAt };
}

async function main() {
  const envMap = parseEnvFile(ENV_PATH);
  const deployment = JSON.parse(fs.readFileSync(DEPLOYMENT_PATH, 'utf8')) as Record<string, unknown>;
  const contractId = (envMap.get('CONTRACT_ID') || String(deployment.contractId || '')).trim();
  const issuerSecret = (envMap.get('ISSUER_SECRET') || '').trim();
  if (!contractId || !issuerSecret) {
    throw new Error('Faltan CONTRACT_ID o ISSUER_SECRET en .env');
  }

  const issuerKp = Keypair.fromSecret(issuerSecret);
  const gustavoKp = envMap.get('DEMO_GUSTAVO_SECRET')
    ? Keypair.fromSecret(envMap.get('DEMO_GUSTAVO_SECRET')!)
    : Keypair.random();
  const carlosKp = envMap.get('DEMO_CARLOS_SECRET')
    ? Keypair.fromSecret(envMap.get('DEMO_CARLOS_SECRET')!)
    : Keypair.random();
  const tiendaKp = envMap.get('DEMO_TIENDA_SECRET')
    ? Keypair.fromSecret(envMap.get('DEMO_TIENDA_SECRET')!)
    : Keypair.random();

  upsertEnvKeys(ENV_PATH, {
    DEMO_GUSTAVO_SECRET: gustavoKp.secret(),
    DEMO_CARLOS_SECRET: carlosKp.secret(),
    DEMO_TIENDA_SECRET: tiendaKp.secret(),
  });
  console.log('✓ Secretos de perfiles demo guardados localmente en .env (gitignored, nunca impresos).');

  const server = new rpc.Server(RPC_URL);

  // 1. Fund all 3 accounts & set up trustlines
  for (const [label, kp] of [
    ['GUSTAVO', gustavoKp],
    ['CARLOS', carlosKp],
    ['TIENDA PRUEBA', tiendaKp],
  ] as const) {
    await ensureFriendbot(kp.publicKey(), label, issuerKp.publicKey());
    await ensureTrustline(server, kp, issuerKp.publicKey(), label);
  }

  // 2. Provision GUSTAVO and CARLOS with S/ 200 total (S/ 100 in Soroban vault + S/ 100 in wallet)
  const vaultResults: Record<string, { openTxHash?: string; expiresAt: number }> = {};
  for (const [id, label, kp] of [
    ['gustavo', 'GUSTAVO', gustavoKp],
    ['carlos', 'CARLOS', carlosKp],
  ] as const) {
    const vaultState = await readOnChainVault(server, contractId, kp.publicKey());
    const horizonState = await getHorizonState(kp.publicKey(), issuerKp.publicKey());
    if (!vaultState.exists && horizonState.balance === '0.0000000') {
      await mintSolesFromIssuer(server, issuerKp, kp.publicKey(), INITIAL_MINT_AMOUNT, label);
    } else if (!vaultState.exists) {
      await mintSolesFromIssuer(server, issuerKp, kp.publicKey(), '100.0000000', label);
    }

    const refreshedVault = await readOnChainVault(server, contractId, kp.publicKey());
    if (!refreshedVault.exists) {
      const opened = await openClientVault(server, contractId, kp, label);
      vaultResults[id] = { openTxHash: opened.txHash, expiresAt: opened.expiresAt };
    } else {
      console.log(`✓ ${label} ya tiene bóveda activa con S/ ${formatStroops(refreshedVault.balance)}.`);
      vaultResults[id] = { expiresAt: refreshedVault.expiresAt };
    }
  }

  const tiendaState = await getHorizonState(tiendaKp.publicKey(), issuerKp.publicKey());
  console.log(`✓ TIENDA PRUEBA lista (${tiendaKp.publicKey()}) — Saldo actual: S/ ${tiendaState.balance} tPEN`);

  const demoProfilesPublic = {
    gustavo: {
      id: 'gustavo',
      name: 'GUSTAVO',
      role: 'cliente',
      publicKey: gustavoKp.publicKey(),
      initialVaultBalance: VAULT_AMOUNT_STROOPS.toString(),
      maxPerVoucher: MAX_PER_VOUCHER_STROOPS.toString(),
      openVaultTx: vaultResults.gustavo?.openTxHash || null,
    },
    carlos: {
      id: 'carlos',
      name: 'CARLOS',
      role: 'cliente',
      publicKey: carlosKp.publicKey(),
      initialVaultBalance: VAULT_AMOUNT_STROOPS.toString(),
      maxPerVoucher: MAX_PER_VOUCHER_STROOPS.toString(),
      openVaultTx: vaultResults.carlos?.openTxHash || null,
    },
    tienda_prueba: {
      id: 'tienda_prueba',
      name: 'TIENDA PRUEBA',
      role: 'comercio',
      publicKey: tiendaKp.publicKey(),
    },
  };

  const updatedDeployment = {
    ...deployment,
    demoProfiles: demoProfilesPublic,
  };

  const jsonContent = `${JSON.stringify(updatedDeployment, null, 2)}\n`;
  fs.writeFileSync(DEPLOYMENT_PATH, jsonContent, 'utf8');
  fs.writeFileSync(PUBLIC_DEPLOYMENT_PATH, jsonContent, 'utf8');

  console.log('\n=== PERFILES DEMO LISTOS EN STELLAR TESTNET ===');
  console.log(`GUSTAVO:       ${gustavoKp.publicKey()}`);
  console.log(`CARLOS:        ${carlosKp.publicKey()}`);
  console.log(`TIENDA PRUEBA: ${tiendaKp.publicKey()}`);
}

main().catch((err: unknown) => {
  console.error('Error configurando perfiles demo:', err);
  process.exit(1);
});
