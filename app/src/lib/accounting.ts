import { parseAmountToStroops } from './stellar';
import type { VaultRecord, VoucherRecord } from './storage';

export interface ClientVaultAccounting {
  initialBudgetStroops: bigint;
  onChainStroops: bigint;
  availableStroops: bigint;
  pendingSpentStroops: bigint;
  settledSpentStroops: bigint;
  totalSpentStroops: bigint;
  pendingCount: number;
  settledCount: number;
}

export function computeClientVaultAccounting(
  vault: VaultRecord,
  allClientVouchers: VoucherRecord[],
  knownDemoInitialStroops: bigint | null = null
): ClientVaultAccounting {
  const scopedVouchers = allClientVouchers.filter(
    (v) =>
      v.signer === vault.signer &&
      Number(v.expiry) <= vault.expiresAt &&
      (!vault.openedAt || v.createdAt >= vault.openedAt)
  );

  const pendingVouchers = scopedVouchers.filter((v) => v.status === 'pendiente');
  const settledVouchers = scopedVouchers.filter((v) => v.status === 'liquidado');

  const pendingSpentStroops = pendingVouchers.reduce((acc, v) => acc + BigInt(v.amount), 0n);
  const settledLocalStroops = settledVouchers.reduce((acc, v) => acc + BigInt(v.amount), 0n);

  const onChainStroops =
    vault.onChainBalance !== undefined ? BigInt(vault.onChainBalance) : BigInt(vault.balance);

  const availableStroops =
    vault.onChainBalance !== undefined
      ? onChainStroops > pendingSpentStroops
        ? onChainStroops - pendingSpentStroops
        : 0n
      : BigInt(vault.balance);

  const explicitInitial = vault.initialBalance ? BigInt(vault.initialBalance) : 0n;
  const fallbackInitial = knownDemoInitialStroops ?? 0n;
  const baselineInitial = explicitInitial > fallbackInitial ? explicitInitial : fallbackInitial;
  const derivedInitial = onChainStroops + settledLocalStroops;
  const initialBudgetStroops = baselineInitial > derivedInitial ? baselineInitial : derivedInitial;

  const onChainDeductedStroops =
    initialBudgetStroops > onChainStroops ? initialBudgetStroops - onChainStroops : 0n;
  const settledSpentStroops =
    settledLocalStroops > onChainDeductedStroops ? settledLocalStroops : onChainDeductedStroops;
  const totalSpentStroops = settledSpentStroops + pendingSpentStroops;

  return {
    initialBudgetStroops,
    onChainStroops,
    availableStroops,
    pendingSpentStroops,
    settledSpentStroops,
    totalSpentStroops,
    pendingCount: pendingVouchers.length,
    settledCount: settledVouchers.length,
  };
}

export interface MerchantRegisterAccounting {
  creditedStellarStroops: bigint;
  pendingOfflineStroops: bigint;
  totalRegisterStroops: bigint;
  settledLocalStroops: bigint;
  pendingCount: number;
  settledCount: number;
}

export function computeMerchantAccounting(
  stellarBalanceDecimal: string | undefined,
  merchantQueue: VoucherRecord[]
): MerchantRegisterAccounting {
  const creditedStellarStroops = stellarBalanceDecimal
    ? parseAmountToStroops(stellarBalanceDecimal) ?? 0n
    : 0n;

  const pendingItems = merchantQueue.filter((v) => v.status === 'pendiente');
  const settledItems = merchantQueue.filter((v) => v.status === 'liquidado');

  const pendingOfflineStroops = pendingItems.reduce((acc, v) => acc + BigInt(v.amount), 0n);
  const settledLocalStroops = settledItems.reduce((acc, v) => acc + BigInt(v.amount), 0n);
  const totalRegisterStroops = creditedStellarStroops + pendingOfflineStroops;

  return {
    creditedStellarStroops,
    pendingOfflineStroops,
    totalRegisterStroops,
    settledLocalStroops,
    pendingCount: pendingItems.length,
    settledCount: settledItems.length,
  };
}
