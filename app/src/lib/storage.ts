import { openDB, DBSchema, IDBPDatabase } from 'idb';

import { evaluateClientExposure, MERCHANT_EXPOSURE_LIMIT } from './voucher';

export interface KeyRecord {
  publicKey: string;
  secretKey: string;
  profileId?: string;
  profileName?: string;
}

export interface VaultRecord {
  signer: string;
  owner: string;
  balance: string;
  onChainBalance?: string;
  initialBalance?: string;
  expiresAt: number;
  maxPerVoucher: string;
  openTxHash?: string;
  openedAt?: number;
  lastSyncedAt?: number;
}

export type ChargeStatus = 'pendiente' | 'liquidado' | 'rechazado';

export interface Voucher {
  id: string;
  signer: string;
  merchant: string;
  merchantName?: string;
  amount: string;
  nonce: string;
  expiry: string;
  signature: string;
  qrString?: string;
  status: ChargeStatus;
  error?: string;
  txHash?: string;
  submissionStarted?: boolean;
  submissionExpiresAt?: number;
  createdAt: number;
}

export type VoucherRecord = Voucher;
export interface Receipt {
  id: string;
  highRiskWarning?: string;
}

export interface CachedVaultRecord {
  signer: string;
  exists: boolean;
  balance: string;
  expiresAt: number;
  maxPerVoucher: string;
  syncedAt: number;
}

interface PagoAseguraoDB extends DBSchema {
  receipts: { key: string; value: Receipt };
  keys: {
    key: string;
    value: KeyRecord;
  };
  vault: {
    key: string;
    value: VaultRecord;
  };
  vouchers: {
    key: string;
    value: VoucherRecord;
  };
  client_vouchers: {
    key: string;
    value: VoucherRecord;
  };
  merchant_vouchers: {
    indexes: { 'by-signer-nonce': [string, string] };
    key: string;
    value: VoucherRecord;
  };
  vault_cache: {
    key: string;
    value: CachedVaultRecord;
  };
}

const DB_NAME = 'pagoasegurao';
// v5 adds the receipt pointer and indexes the existing signed identities. Future shape changes must migrate records in
// the upgrade transaction, preserving IDs, pending submissions and signatures.
const DB_VERSION = 5;

let dbPromise: Promise<IDBPDatabase<PagoAseguraoDB>> | null = null;

export async function getDb(): Promise<IDBPDatabase<PagoAseguraoDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PagoAseguraoDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion < 5) db.createObjectStore('receipts');
        if (!db.objectStoreNames.contains('keys')) db.createObjectStore('keys');
        if (!db.objectStoreNames.contains('vault')) db.createObjectStore('vault');
        if (!db.objectStoreNames.contains('vouchers')) db.createObjectStore('vouchers');
        if (!db.objectStoreNames.contains('client_vouchers')) db.createObjectStore('client_vouchers');
        if (!db.objectStoreNames.contains('merchant_vouchers')) db.createObjectStore('merchant_vouchers');
        if (oldVersion < 5) tx.objectStore('merchant_vouchers').createIndex('by-signer-nonce', ['signer', 'nonce']);
        if (!db.objectStoreNames.contains('vault_cache')) db.createObjectStore('vault_cache');

        // Migrating from earlier contract deployments to v4 (CDM5ZV...): clear stale vaults & voucher queues
        if (oldVersion > 0 && oldVersion < 4) {
          tx.objectStore('vault').clear();
          tx.objectStore('client_vouchers').clear();
          tx.objectStore('merchant_vouchers').clear();
          tx.objectStore('vault_cache').clear();
        }
      },
    });
  }
  return dbPromise;
}

export async function saveKeys(key: string, record: KeyRecord): Promise<void> {
  const db = await getDb();
  await db.put('keys', record, key);
}

export async function getKeys(key: string): Promise<KeyRecord | undefined> {
  const db = await getDb();
  return db.get('keys', key);
}

export async function deleteKeys(key: string): Promise<void> {
  const db = await getDb();
  await db.delete('keys', key);
}

export async function saveVault(key: string, record: VaultRecord): Promise<void> {
  const db = await getDb();
  await db.put('vault', record, key);
}

export async function getVault(key: string): Promise<VaultRecord | undefined> {
  const db = await getDb();
  return db.get('vault', key);
}

export async function deleteVault(key: string): Promise<void> {
  const db = await getDb();
  await db.delete('vault', key);
}

export async function saveProfileKeys(profileId: string, record: KeyRecord): Promise<void> {
  const db = await getDb();
  await db.put('keys', record, `profile:${profileId}`);
}

export async function getProfileKeys(profileId: string): Promise<KeyRecord | undefined> {
  const db = await getDb();
  return db.get('keys', `profile:${profileId}`);
}

export async function saveVaultForSigner(signer: string, record: VaultRecord): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('vault', 'readwrite');
  await tx.store.put(record, `client_vault:${signer}`);
  await tx.store.put(record, 'client_vault');
  await tx.done;
}

export async function getVaultForSigner(signer: string): Promise<VaultRecord | undefined> {
  const db = await getDb();
  const specific = await db.get('vault', `client_vault:${signer}`);
  if (specific) return specific;
  const legacy = await db.get('vault', 'client_vault');
  if (legacy && legacy.signer === signer) return legacy;
  return undefined;
}

export async function deleteVaultForSigner(signer: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('vault', 'readwrite');
  await tx.store.delete(`client_vault:${signer}`);
  const legacy = await tx.store.get('client_vault');
  if (legacy && legacy.signer === signer) {
    await tx.store.delete('client_vault');
  }
  await tx.done;
}

export async function saveClientVoucher(record: VoucherRecord): Promise<void> {
  const db = await getDb();
  await db.put('client_vouchers', record, record.id);
}

export async function getClientVouchers(): Promise<VoucherRecord[]> {
  const db = await getDb();
  return db.getAll('client_vouchers');
}

export async function updateClientVoucherStatus(
  id: string,
  status: VoucherRecord['status'],
  txHash?: string,
  error?: string
): Promise<void> {
  const db = await getDb();
  const v = await db.get('client_vouchers', id);
  if (v) {
    v.status = status;
    if (txHash) v.txHash = txHash;
    v.error = error;
    await db.put('client_vouchers', v, id);
  }
}

export async function clearClientVouchers(): Promise<void> {
  const db = await getDb();
  await db.clear('client_vouchers');
}

const LAST_RECEIPT = 'last-received:v1';

export async function getLastReceipt(): Promise<Receipt | undefined> {
  return (await getDb()).get('receipts', LAST_RECEIPT);
}

export async function saveMerchantVoucher(record: Voucher, receipt: Receipt): Promise<
  { status: 'saved' | 'duplicate' } | { status: 'over-limit'; available: bigint }
> {
  const db = await getDb();
  const tx = db.transaction(['merchant_vouchers', 'receipts'], 'readwrite');
  const store = tx.objectStore('merchant_vouchers');
  // Older rows use a shortened signer in their ID. Compare the signed identity too.
  const existing = await store.index('by-signer-nonce').getKey([record.signer, record.nonce]);
  if (existing !== undefined || await store.getKey(record.id) !== undefined) {
    await tx.done;
    return { status: 'duplicate' };
  }
  const queue = await store.getAll();
  const { priorPendingStroops, projectedTotalStroops } = evaluateClientExposure(
    record.signer, BigInt(record.amount), queue.filter((v) => v.merchant === record.merchant)
  );
  if (projectedTotalStroops > MERCHANT_EXPOSURE_LIMIT) {
    await tx.done;
    const remaining = MERCHANT_EXPOSURE_LIMIT - priorPendingStroops;
    return { status: 'over-limit', available: remaining > 0n ? remaining : 0n };
  }
  await store.add(record, record.id);
  await tx.objectStore('receipts').put(receipt, LAST_RECEIPT);
  await tx.done;
  return { status: 'saved' };
}

export async function getMerchantVouchers(): Promise<VoucherRecord[]> {
  const db = await getDb();
  return db.getAll('merchant_vouchers');
}

export async function hasMerchantVoucher(signer: string, nonce: string): Promise<boolean> {
  const db = await getDb();
  return (await db.getKeyFromIndex('merchant_vouchers', 'by-signer-nonce', [signer, nonce])) !== undefined;
}

export async function updateMerchantVoucherStatus(
  id: string,
  status: VoucherRecord['status'],
  txHash?: string | null,
  error?: string,
  submissionStarted?: boolean,
  submissionExpiresAt?: number
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('merchant_vouchers', 'readwrite');
  const v = await tx.store.get(id);
  if (v && v.status !== 'liquidado') {
    // Only a definitive rejection may be reset for another submission.
    if (v.status === 'rechazado' && status === 'pendiente') {
      const queue = await tx.store.getAll();
      const { projectedTotalStroops } = evaluateClientExposure(
        v.signer, BigInt(v.amount), queue.filter((item) => item.merchant === v.merchant)
      );
      if (projectedTotalStroops > MERCHANT_EXPOSURE_LIMIT) {
        await tx.done;
        throw new Error('Reintentar este vale supera el límite de S/ 50 del comercio.');
      }
      delete v.txHash;
      delete v.submissionStarted;
      delete v.submissionExpiresAt;
    }
    if (submissionStarted) v.submissionStarted = true;
    v.status = status;
    if (txHash === null) {
      delete v.txHash;
      delete v.submissionExpiresAt;
    } else if (txHash) {
      v.txHash = txHash;
      if (submissionExpiresAt !== undefined) v.submissionExpiresAt = submissionExpiresAt;
    }
    v.error = error;
    await tx.store.put(v, id);
  }
  await tx.done;
}

export async function clearMerchantVouchers(): Promise<void> {
  const db = await getDb();
  await db.clear('merchant_vouchers');
}

export async function saveVaultCache(record: CachedVaultRecord): Promise<void> {
  const db = await getDb();
  await db.put('vault_cache', record, record.signer);
}

export async function getVaultCache(signer: string): Promise<CachedVaultRecord | undefined> {
  const db = await getDb();
  return db.get('vault_cache', signer);
}
