import { FlowDialog } from '../components/FlowDialog';
import { ExchangeHeading } from '../components/ExchangeHeading';
import React, { useEffect, useState, useCallback, useRef, lazy, Suspense } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  TESTNET_CONFIG,
  AccountBalances,
  randomKeypair,
  keypairFromSecret,
  fetchAccountBalances,
  activateAccountWithFaucet,
  openVaultOnChain,
  topUpVaultOnChain,
  closeVaultOnChain,
  fetchVaultFromRelayer,
  checkVoucherRedeemedOnChain,
  parseAmountToStroops,
  formatStroops,
  formatSoles,
} from '../lib/stellar';
import {
  saveKeys,
  getKeys,
  saveVault,
  getVault,
  deleteVault,
  saveClientVoucher,
  getClientVouchers,
  updateClientVoucherStatus,
  KeyRecord,
  VaultRecord,
  VoucherRecord,
} from '../lib/storage';
import { generateNonce } from '../lib/qr';
import { decodeQRA, encodeQRB, evaluateClientExposure, QRAPayload } from '../lib/voucher';
const QRScanner = lazy(() =>
  import('../components/QRScanner').then((m) => ({ default: m.QRScanner }))
);
import {
  Wallet,
  ShieldCheck,
  QrCode,
  ArrowRight,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Lock,
  Unlock,
  Clock,
  History,
  Copy,
  Check,
  ExternalLink,
  PlusCircle,
  X,
} from 'lucide-react';

const CLIENT_VAULT_PRESETS = ['20', '50', '100', '200'];

interface StatusAlert {
  type: 'ok' | 'error' | 'info' | 'warning';
  text: string;
  txHash?: string;
}

function computeAvailableVaultBalance(
  vault: VaultRecord,
  vouchers: VoucherRecord[]
): bigint {
  if (vault.onChainBalance !== undefined) {
    const base = BigInt(vault.onChainBalance);
    const activeHold = vouchers
      .filter(
        (v) =>
          v.signer === vault.signer &&
          v.status === 'pendiente' &&
          Number(v.expiry) <= vault.expiresAt &&
          (!vault.openedAt || v.createdAt >= vault.openedAt)
      )
      .reduce((acc, v) => acc + BigInt(v.amount), 0n);
    return base > activeHold ? base - activeHold : 0n;
  }
  return BigInt(vault.balance);
}

export default function ClienteScreen() {
  const [keyRecord, setKeyRecord] = useState<KeyRecord | null>(null);
  const [vaultRecord, setVaultRecord] = useState<VaultRecord | null>(null);
  const [balances, setBalances] = useState<AccountBalances | null>(null);
  const [step, setStep] = useState<'cuenta' | 'boveda' | 'confirm_pay' | 'show_qrb'>('cuenta');

  // Vault open form (Peruvian Soles — tPEN)
  const [vaultAmount, setVaultAmount] = useState<string>('100');
  const [vaultDurationSec, setVaultDurationSec] = useState<string>('259200'); // 3 days default
  const [maxPerVoucher, setMaxPerVoucher] = useState<string>('30');

  // Top-up form
  const [showTopUp, setShowTopUp] = useState<boolean>(false);
  const [topUpAmount, setTopUpAmount] = useState<string>('50');

  const scanTrigger = useRef<HTMLButtonElement>(null);
  const signing = useRef(false);
  // Payment flow
  const [scanningQRA, setScanningQRA] = useState<boolean>(false);
  const [scannedQRA, setScannedQRA] = useState<QRAPayload | null>(null);
  const [generatedQRB, setGeneratedQRB] = useState<string>('');
  const [lastPaidAmount, setLastPaidAmount] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [statusMsg, setStatusMsg] = useState<StatusAlert | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [history, setHistory] = useState<VoucherRecord[]>([]);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  const syncFromChain = useCallback(async (pubKey: string, silent = false) => {
    if (!silent) setBusyAction('sync');
    try {
      const remote = await fetchVaultFromRelayer(pubKey);
      setBalances(remote.balances);
      const localVault = await getVault('client_vault');
      const allVouchers = await getClientVouchers();

      // A device-clock estimate must never permanently reject a pending voucher.
      const pendingForSigner = allVouchers.filter((v) => v.signer === pubKey && v.status === 'pendiente');
      if (pendingForSigner.length > 0) {
        await Promise.all(
          pendingForSigner.map(async (v) => {
            const redeemed = await checkVoucherRedeemedOnChain(pubKey, v.nonce);
            if (redeemed === true) {
              await updateClientVoucherStatus(v.id, 'liquidado');
            } else if (!remote.exists && redeemed === false) {
              await updateClientVoucherStatus(v.id, 'rechazado', undefined, 'Bóveda cerrada');
            }
          })
        );
      }

      const freshVouchers = (await getClientVouchers()).sort((a, b) => b.createdAt - a.createdAt);
      setHistory(freshVouchers);

      if (remote.exists && remote.vault) {
        const mergedBase: VaultRecord = {
          signer: pubKey,
          owner: remote.vault.owner,
          balance: remote.vault.balance,
          onChainBalance: remote.vault.balance,
          expiresAt: remote.vault.expiresAt,
          maxPerVoucher: remote.vault.maxPerVoucher,
          openTxHash: localVault?.openTxHash,
          openedAt: localVault && localVault.expiresAt === remote.vault.expiresAt ? localVault.openedAt : undefined,
          lastSyncedAt: remote.syncedAt,
        };
        const effectiveBalance = computeAvailableVaultBalance(mergedBase, freshVouchers);
        const merged: VaultRecord = {
          ...mergedBase,
          balance: effectiveBalance.toString(),
        };
        await saveVault('client_vault', merged);
        setVaultRecord(merged);
      } else {
        if (localVault) {
          await deleteVault('client_vault');
          setVaultRecord(null);
        }
      }
      if (!silent) {
        setStatusMsg({ type: 'ok', text: 'Estado sincronizado con Stellar Testnet.' });
      }
    } catch (err: unknown) {
      try {
        const bal = await fetchAccountBalances(pubKey);
        setBalances(bal);
      } catch {}
      if (!silent) {
        setStatusMsg({
          type: 'warning',
          text: err instanceof Error ? err.message : 'Sin conexión a Stellar Testnet. Usando datos locales.',
        });
      }
    } finally {
      if (!silent) setBusyAction(null);
    }
  }, []);

  const loadLocalState = useCallback(async () => {
    try {
      const savedKey = await getKeys('client');
      if (savedKey) {
        setKeyRecord(savedKey);
        setStep('boveda');
        const savedVault = await getVault('client_vault');
        if (savedVault) {
          setVaultRecord(savedVault);
        }
        if (typeof navigator === 'undefined' || navigator.onLine) {
          syncFromChain(savedKey.publicKey, true);
        }
      }
      const allVouchers = await getClientVouchers();
      setHistory(allVouchers.sort((a, b) => b.createdAt - a.createdAt));
    } catch (e) {
      console.error('Error loading client state', e);
    }
  }, [syncFromChain]);

  useEffect(() => {
    loadLocalState();
  }, [loadLocalState]);

  useEffect(() => {
    if (!vaultRecord) return;
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [vaultRecord]);

  useEffect(() => {
    const handleOnline = () => {
      if (keyRecord) {
        syncFromChain(keyRecord.publicKey, true);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [keyRecord, syncFromChain]);

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setStatusMsg({ type: 'info', text: 'Copia manualmente el código mostrado.' });
    }
  };

  const handleCrearCuenta = async () => {
    const kp = randomKeypair();
    const record: KeyRecord = {
      publicKey: kp.publicKey(),
      secretKey: kp.secret(),
    };
    await saveKeys('client', record);
    setKeyRecord(record);
    setBalances({ exists: false, xlm: '0', balance: '0', hasTrustline: false });
    setStep('boveda');
    setStatusMsg({
      type: 'ok',
      text: 'Cuenta creada en este celular. Ahora actívala en línea para recibir S/ 200.00 de prueba.',
    });
  };

  const handleActivarYFaucet = async () => {
    if (!keyRecord) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusMsg({ type: 'error', text: 'Necesitas conexión a internet para recargar en Stellar Testnet.' });
      return;
    }

    setBusyAction('faucet');
    setStatusMsg({
      type: 'info',
      text: 'Activando cuenta en Stellar Testnet (Friendbot + trustline tPEN + S/ 200.00 de prueba)...',
    });

    try {
      const kp = keypairFromSecret(keyRecord.secretKey);
      const result = await activateAccountWithFaucet(kp, true);
      setBalances(result.balances);
      setStatusMsg({
        type: 'ok',
        text: result.message,
        txHash: result.txHash,
      });
    } catch (err: unknown) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al activar la cuenta en Stellar Testnet.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleAbrirBoveda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyRecord) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusMsg({ type: 'error', text: 'Necesitas conexión a internet para abrir tu bóveda en Soroban.' });
      return;
    }

    const units = parseAmountToStroops(vaultAmount);
    const maxUnits = parseAmountToStroops(maxPerVoucher);
    if (!units) {
      setStatusMsg({ type: 'error', text: 'Ingresa un monto válido en Soles (S/) para la bóveda.' });
      return;
    }
    if (!maxUnits || maxUnits > units) {
      setStatusMsg({
        type: 'error',
        text: 'El tope por compra debe ser mayor a S/ 0 y no superar el monto total apartado.',
      });
      return;
    }

    const duration = parseInt(vaultDurationSec, 10);
    const expiresAt = Math.floor(Date.now() / 1000) + duration;

    setBusyAction('open_vault');
    setStatusMsg({
      type: 'info',
      text: `Apartando ${formatSoles(units)} en el contrato Soroban (confirmando en Stellar Testnet)...`,
    });

    try {
      const kp = keypairFromSecret(keyRecord.secretKey);
      const txHash = await openVaultOnChain(kp, units, expiresAt, maxUnits);

      const vRecord: VaultRecord = {
        signer: keyRecord.publicKey,
        owner: keyRecord.publicKey,
        balance: units.toString(),
        onChainBalance: units.toString(),
        expiresAt,
        maxPerVoucher: maxUnits.toString(),
        openTxHash: txHash,
        openedAt: Date.now(),
        lastSyncedAt: Date.now(),
      };
      await saveVault('client_vault', vRecord);
      setVaultRecord(vRecord);

      const freshBal = await fetchAccountBalances(keyRecord.publicKey);
      setBalances(freshBal);

      setStatusMsg({
        type: 'ok',
        text: `¡Bóveda abierta en Soroban con ${formatSoles(units)}! Ya puedes activar el Modo Avión y pagar sin señal.`,
        txHash,
      });
    } catch (err: unknown) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo abrir la bóveda en Stellar Testnet.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyRecord || !vaultRecord) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusMsg({ type: 'error', text: 'Necesitas internet para recargar tu bóveda en Soroban.' });
      return;
    }
    const units = parseAmountToStroops(topUpAmount);
    if (!units) {
      setStatusMsg({ type: 'error', text: 'Ingresa un monto válido en Soles para recargar.' });
      return;
    }

    setBusyAction('top_up');
    setStatusMsg({ type: 'info', text: `Agregando ${formatSoles(units)} a tu bóveda en Soroban...` });
    try {
      const kp = keypairFromSecret(keyRecord.secretKey);
      const txHash = await topUpVaultOnChain(kp, units);
      const currentOnChain = BigInt(vaultRecord.onChainBalance ?? vaultRecord.balance);
      const newOnChain = currentOnChain + units;
      const baseUpdated: VaultRecord = {
        ...vaultRecord,
        onChainBalance: newOnChain.toString(),
        lastSyncedAt: Date.now(),
      };
      const updatedBalance = computeAvailableVaultBalance(
        baseUpdated,
        history
      );
      const updatedVault: VaultRecord = {
        ...baseUpdated,
        balance: updatedBalance.toString(),
      };
      await saveVault('client_vault', updatedVault);
      setVaultRecord(updatedVault);
      setShowTopUp(false);
      const freshBal = await fetchAccountBalances(keyRecord.publicKey);
      setBalances(freshBal);
      setStatusMsg({
        type: 'ok',
        text: `¡Bóveda recargada con +${formatSoles(units)}!`,
        txHash,
      });
    } catch (err: unknown) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'No se pudo recargar la bóveda.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCloseVault = async () => {
    if (!keyRecord || !vaultRecord) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusMsg({ type: 'error', text: 'Necesitas internet para cerrar la bóveda en Soroban.' });
      return;
    }
    setBusyAction('close_vault');
    setStatusMsg({
      type: 'info',
      text: 'Cerrando bóveda en Soroban y devolviendo tus Soles restantes a tu cuenta...',
    });

    try {
      const kp = keypairFromSecret(keyRecord.secretKey);
      const txHash = await closeVaultOnChain(kp);
      await deleteVault('client_vault');
      setVaultRecord(null);
      const pendingVouchers = (await getClientVouchers()).filter(
        (v) => v.signer === keyRecord.publicKey && v.status === 'pendiente'
      );
      for (const pv of pendingVouchers) {
        await updateClientVoucherStatus(pv.id, 'rechazado', undefined, 'Bóveda cerrada');
      }
      const updatedHistory = (await getClientVouchers()).sort((a, b) => b.createdAt - a.createdAt);
      setHistory(updatedHistory);
      const freshBal = await fetchAccountBalances(keyRecord.publicKey);
      setBalances(freshBal);
      setStatusMsg({
        type: 'ok',
        text: '¡Bóveda cerrada! Todo tu saldo no gastado fue devuelto a tu wallet en Stellar Testnet.',
        txHash,
      });
    } catch (err: unknown) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo cerrar la bóveda todavía.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanQRAResult = (scannedText: string) => {
    setScanningQRA(false);
    const payload = decodeQRA(scannedText);
    if (!payload) {
      setStatusMsg({ type: 'error', text: 'QR-A inválido o no reconocido como cobro de PagoAsegurao.' });
      return;
    }

    if (!vaultRecord) {
      setStatusMsg({ type: 'error', text: 'Primero debes abrir una bóveda con fondos apartados.' });
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    if (now >= vaultRecord.expiresAt) {
      setStatusMsg({
        type: 'error',
        text: 'Tu bóveda ya venció. Ciérrala en línea para recuperar tu saldo y abrir una nueva.',
      });
      return;
    }

    const currentBalance = computeAvailableVaultBalance(vaultRecord, history);
    const maxAllowed = BigInt(vaultRecord.maxPerVoucher);

    if (payload.amount <= 0n) {
      setStatusMsg({ type: 'error', text: 'El monto del cobro debe ser mayor a S/ 0.' });
      return;
    }

    if (payload.amount > currentBalance) {
      setStatusMsg({
        type: 'error',
        text: `Saldo insuficiente en tu bóveda. Disponible: ${formatSoles(currentBalance)}; cobro: ${formatSoles(payload.amount)}.`,
      });
      return;
    }

    if (payload.amount > maxAllowed) {
      setStatusMsg({
        type: 'error',
        text: `El cobro (${formatSoles(payload.amount)}) supera tu tope de ${formatSoles(maxAllowed)} por vale.`,
      });
      return;
    }

    setScannedQRA(payload);
    setStep('confirm_pay');
    setStatusMsg(null);
  };

  const handleConfirmarPago = async () => {
    if (!keyRecord || !vaultRecord || !scannedQRA || signing.current) return;
    signing.current = true;
    setStatusMsg(null);

    try {
      const kp = keypairFromSecret(keyRecord.secretKey);
      const expiry = BigInt(vaultRecord.expiresAt);

      // Avoid any local nonce reuse
      const existingVouchers = await getClientVouchers();
      if (expiry <= BigInt(Math.floor(Date.now() / 1000))) {
        throw new Error('Tu bóveda ya venció.');
      }
      const currentAvailable = computeAvailableVaultBalance(vaultRecord, existingVouchers);
      if (scannedQRA.amount > currentAvailable) {
        throw new Error(`Solo te quedan ${formatSoles(currentAvailable > 0n ? currentAvailable : 0n)} disponibles sin señal. Ajusta el monto o usa otro método de pago.`);
      }
      if (scannedQRA.maxOfflineExposure !== undefined) {
        const { priorPendingStroops, projectedTotalStroops } = evaluateClientExposure(
          keyRecord.publicKey,
          scannedQRA.amount,
          existingVouchers.filter((record) => record.merchant === scannedQRA.merchantAddress)
        );
        if (projectedTotalStroops > scannedQRA.maxOfflineExposure) {
          const remaining = scannedQRA.maxOfflineExposure - priorPendingStroops;
          throw new Error(`Este comercio solo puede aceptar ${formatSoles(remaining > 0n ? remaining : 0n)} más en vales pendientes. Ajusta el monto o usa otro método de pago.`);
        }
      }
      const usedNonces = new Set(
        existingVouchers.filter((v) => v.signer === keyRecord.publicKey).map((v) => v.nonce)
      );
      let uniqueNonce = generateNonce();
      while (usedNonces.has(uniqueNonce.toString())) {
        uniqueNonce = generateNonce();
      }

      const { qrString, voucher } = encodeQRB(
        TESTNET_CONFIG.contractId,
        kp,
        scannedQRA.merchantAddress,
        scannedQRA.amount,
        expiry,
        uniqueNonce
      );

      const vRecord: VoucherRecord = {
        id: `client-voucher-${voucher.nonce}`,
        signer: voucher.signer,
        merchant: voucher.merchant,
        amount: voucher.amount,
        nonce: voucher.nonce,
        expiry: voucher.expiry,
        signature: voucher.signature,
        qrString,
        status: 'pendiente',
        createdAt: Date.now(),
      };
      await saveClientVoucher(vRecord);
      const nextVouchers = [vRecord, ...existingVouchers].sort((a, b) => b.createdAt - a.createdAt);
      setHistory(nextVouchers);

      const currentBalance = BigInt(vaultRecord.balance);
      const newBalance =
        vaultRecord.onChainBalance !== undefined
          ? computeAvailableVaultBalance(vaultRecord, nextVouchers)
          : currentBalance > scannedQRA.amount
          ? currentBalance - scannedQRA.amount
          : 0n;
      const updatedVault: VaultRecord = { ...vaultRecord, balance: newBalance.toString() };
      await saveVault('client_vault', updatedVault);
      setVaultRecord(updatedVault);

      setGeneratedQRB(qrString);
      setLastPaidAmount(formatSoles(scannedQRA.amount));
      setScannedQRA(null);
      setStep('show_qrb');
      setStatusMsg({
        type: 'ok',
        text: 'Vale firmado offline con Ed25519. Muéstraselo al comercio para que lo escanee.',
      });
    } catch (err: unknown) {
      setStatusMsg({ type: 'error', text: `Error al firmar vale: ${err instanceof Error ? err.message : 'Inténtalo nuevamente'}` });
    } finally {
      signing.current = false;
    }
  };

  const isVaultExpired = vaultRecord ? nowSec >= vaultRecord.expiresAt : false;
  const secondsUntilExpiry = vaultRecord ? Math.max(0, vaultRecord.expiresAt - nowSec) : 0;
  const walletBalanceStroops = balances?.balance ? (parseAmountToStroops(balances.balance) ?? 0n) : 0n;
  const spendableVaultBalance = vaultRecord
    ? computeAvailableVaultBalance(vaultRecord, history)
    : 0n;

  return (
    <div className="cliente-container">
      {/* Status alert banner */}
      {statusMsg && !(step === 'confirm_pay' && statusMsg.type === 'error') && (
        <div className={`alert alert-${statusMsg.type}`}>
          <div className="alert-top-row">
            <div className="alert-body" role="status" aria-live="polite">
              {statusMsg.type === 'ok' && <CheckCircle size={18} className="inline-icon" />}
              {statusMsg.type === 'error' && <AlertCircle size={18} className="inline-icon" />}
              {statusMsg.type === 'warning' && <AlertCircle size={18} className="inline-icon" />}
              {statusMsg.type === 'info' && <RefreshCw size={18} className="inline-icon spin" />}
              <span>{statusMsg.text}</span>
            </div>
            <button
              type="button"
              className="alert-close"
              aria-label="Cerrar aviso"
              onClick={() => setStatusMsg(null)}
            >
              <X size={16} />
            </button>
          </div>
          {statusMsg.txHash && (
            <a
              href={`${TESTNET_CONFIG.explorerBase}/tx/${statusMsg.txHash}`}
              target="_blank"
              rel="noreferrer"
              className="link-explorer alert-link"
            >
              <ExternalLink size={13} /> Ver en stellar.expert
            </a>
          )}
        </div>
      )}

      {/* Screen 1: Create local device account */}
      {!keyRecord && (
        <div className="card">
          <div className="card-header">
            <Wallet className="icon-main" />
            <h2>Bienvenido a PagoAsegurao</h2>
            <p>
              Prepara saldo de prueba mientras tengas internet. Para pagar sin señal, escanea el QR del comercio y muéstrale tu vale.
            </p>
          </div>
          <button className="btn btn-primary btn-block" onClick={handleCrearCuenta}>
            Crear cuenta en este celular
          </button>
          <p className="disclaimer-note">
            Solo Stellar Testnet · Soles de prueba (tPEN) sin valor económico · Clave de demo guardada en este navegador.
          </p>
        </div>
      )}

      {/* Active client dashboard */}
      {keyRecord && (
        <>
          {/* Wallet & Testnet Account Card */}
          <div className="card account-bar-card">
            <div className="vault-header">
              <span className="badge">
                <Wallet size={14} /> Cuenta Cliente
              </span>
              <div className="address-actions">
                <button
                  type="button"
                  className="btn-chip"
                  aria-label={`Copiar dirección del cliente ${keyRecord.publicKey.slice(0, 6)}…${keyRecord.publicKey.slice(-4)}`}
                  onClick={() => handleCopy(keyRecord.publicKey, 'client-addr')}
                  title={keyRecord.publicKey}
                >
                  {keyRecord.publicKey.slice(0, 6)}...{keyRecord.publicKey.slice(-4)}
                  {copiedId === 'client-addr' ? <Check size={12} /> : <Copy size={12} />}
                </button>
                <span className="visually-hidden" role="status">
                  {copiedId === 'client-addr' ? 'Dirección copiada' : ''}
                </span>
                <a
                  href={`${TESTNET_CONFIG.explorerBase}/account/${keyRecord.publicKey}`}
                  target="_blank"
                  rel="noreferrer"
                  className="link-explorer"
                  aria-label="Ver cuenta en Stellar"
                  title="Ver cuenta en stellar.expert"
                >
                  <ExternalLink size={13} />
                </a>
              </div>
            </div>

            <div className="wallet-balance-row">
              <div>
                <span className="stat-label">Saldo disponible para preparar</span>
                <span className="wallet-balance-val">
                  {balances ? formatSoles(parseAmountToStroops(balances.balance) ?? 0n) : '—'} <small>tPEN</small>
                </span>
              </div>
              <div className="wallet-btn-col">
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={handleActivarYFaucet}
                  disabled={busyAction !== null}
                >
                  <RefreshCw size={14} className={busyAction === 'faucet' ? 'spin' : ''} />
                  {balances?.hasTrustline ? '+ S/ 200.00' : 'Activar y pedir S/ 200'}
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => syncFromChain(keyRecord.publicKey)}
                  disabled={busyAction !== null}
                  title="Sincronizar saldo y bóveda desde Stellar Testnet"
                >
                  <RefreshCw size={13} className={busyAction === 'sync' ? 'spin' : ''} /> Sincronizar
                </button>
              </div>
            </div>

            {balances && !balances.hasTrustline && (
              <p className="subtext helper-warn">
                Paso 1: Presiona <strong>"Activar y pedir S/ 200"</strong> con internet para fondear tu cuenta y recibir
                Soles de prueba (tPEN).
              </p>
            )}
          </div>

          {/* Active Vault Card */}
          {vaultRecord && <div className="card vault-summary-card">
            <div className="vault-header">
              <span className="badge">
                <ShieldCheck size={14} /> Saldo para pagar sin señal
              </span>
              {vaultRecord && (
                <span className={`status-badge ${isVaultExpired ? 'status-rechazado' : 'status-liquidado'}`}>
                  {isVaultExpired ? 'Plazo cumplido según tu teléfono' : 'Preparado para pagar'}
                </span>
              )}
            </div>

            <div className="vault-balance-display">
              <span className="label">Saldo disponible para pagar offline:</span>
              <span className="balance-amount">
                S/ {vaultRecord ? formatStroops(spendableVaultBalance) : '0.00'} <small>tPEN</small>
              </span>
              {vaultRecord ? (
                <>
                  <span className="vault-limits">
                    <Clock size={14} /> Vence: {new Date(vaultRecord.expiresAt * 1000).toLocaleString()} · Tope/vale:{' '}
                    {formatSoles(vaultRecord.maxPerVoucher)}
                  </span>
                  {!isVaultExpired && secondsUntilExpiry <= 300 && (
                    <span className="vault-countdown">
                      Vence en {Math.floor(secondsUntilExpiry / 60)}m {secondsUntilExpiry % 60}s
                    </span>
                  )}
                </>
              ) : (
                <span className="vault-limits">
                  Aún no tienes una bóveda activa. Aparta Soles abajo mientras tengas conexión.
                </span>
              )}
            </div>

            <div className="action-buttons-grid">
              <button
                className="btn btn-action-pay"
                disabled={!vaultRecord || isVaultExpired || spendableVaultBalance <= 0n}
                ref={scanTrigger}
                onClick={() => setScanningQRA(true)}
              >
                <QrCode size={20} />
                <span>Escanear el QR del comercio</span>
              </button>

              {vaultRecord && !isVaultExpired && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowTopUp((prev) => !prev)}
                  disabled={busyAction !== null}
                >
                  <PlusCircle size={16} /> Recargar bóveda (+ S/)
                </button>
              )}

              {vaultRecord && (
                <button
                  type="button"
                  className={`btn ${isVaultExpired ? 'btn-primary' : 'btn-secondary'}`}
                  disabled={!isVaultExpired || busyAction !== null}
                  onClick={handleCloseVault}
                >
                  <Unlock size={16} />
                  {busyAction === 'close_vault'
                    ? 'Cerrando bóveda en Soroban...'
                    : isVaultExpired
                    ? 'Cerrar bóveda y recuperar saldo restante'
                    : 'Cerrar bóveda (disponible al vencer)'}
                </button>
              )}
            </div>

            {/* Inline Top-Up Form */}
            {vaultRecord && showTopUp && !isVaultExpired && (
              <form onSubmit={handleTopUp} className="inline-topup-form">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Monto de recarga en soles"
                  value={topUpAmount}
                  onChange={(e) => setTopUpAmount(e.target.value)}
                  placeholder="Monto en S/"
                  className="input-text"
                  required
                />
                <button type="submit" className="btn btn-primary" disabled={busyAction !== null}>
                  {busyAction === 'top_up' ? 'Enviando...' : 'Agregar S/'}
                </button>
              </form>
            )}
          </div>}

          {/* Open Vault Form */}
          {!vaultRecord && (
            <div className="card">
              <div className="card-header">
                <Lock size={20} className="inline-icon" />
                <h3>Preparar saldo para pagar sin señal</h3>
                <p>
                  Elige cuánto de tu saldo de prueba quieres usar sin internet. Cuando venza el plazo, podrás recuperar lo que sobre.
                </p>
              </div>

              <form onSubmit={handleAbrirBoveda} className="form-vertical">
                <div className="form-group">
                  <label htmlFor="reserve-amount">Monto total a apartar (S/):</label>
                  <input id="reserve-amount"
                    type="text"
                    inputMode="decimal"
                    value={vaultAmount}
                    onChange={(e) => setVaultAmount(e.target.value)}
                    className="input-text"
                    required
                  />
                  <div className="preset-chips">
                    {CLIENT_VAULT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`preset-chip ${vaultAmount === preset ? 'active' : ''}`}
                        onClick={() => setVaultAmount(preset)}
                      >
                        S/ {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="purchase-limit">Tope máximo por compra (S/):</label>
                  <input id="purchase-limit"
                    type="text"
                    inputMode="decimal"
                    value={maxPerVoucher}
                    onChange={(e) => setMaxPerVoucher(e.target.value)}
                    className="input-text"
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="reserve-duration">Vigencia de la bóveda:</label>
                  <select id="reserve-duration"
                    value={vaultDurationSec}
                    onChange={(e) => setVaultDurationSec(e.target.value)}
                    className="input-text"
                  >
                    <option value="120">2 minutos (prueba rápida de cierre)</option>
                    <option value="3600">1 hora</option>
                    <option value="86400">1 día</option>
                    <option value="259200">3 días (Recomendado para ferias)</option>
                    <option value="604800">7 días</option>
                  </select>
                </div>

                {walletBalanceStroops <= 0n && (
                  <p className="subtext helper-warn">
                    Primero presiona <strong>"Activar y pedir S/ 200"</strong> arriba con internet.
                  </p>
                )}

                <button
                  type="submit"
                  className="btn btn-primary btn-block"
                  disabled={busyAction !== null || walletBalanceStroops <= 0n}
                >
                  <ShieldCheck size={18} />
                  {busyAction === 'open_vault'
                    ? 'Confirmando en Stellar Testnet...'
                    : `Preparar ${formatSoles(parseAmountToStroops(vaultAmount) ?? 0n)}`}
                </button>
              </form>
            </div>
          )}

          {/* Confirm Payment Modal */}
          {step === 'confirm_pay' && scannedQRA && (
            <FlowDialog label="Confirmar pago" onClose={() => setStep('boveda')}>
              <div className="scanner-content">
                <div className="modal-header">
                  <h3>Revisa tu pago</h3>
                </div>
                <div className="confirm-box">
                  <div className="confirm-amount">
                    <span>Monto a pagar:</span>
                    <h2>{formatSoles(scannedQRA.amount)}</h2>
                  </div>
                  <p className="payment-recipient">{scannedQRA.merchantName
                    ? `Para ${scannedQRA.merchantName}` : 'Comercio receptor'}</p>
                  <details className="payment-address">
                    <summary>{scannedQRA.merchantAddress.slice(0, 4)}…{scannedQRA.merchantAddress.slice(-4)}</summary>
                    <button type="button" className="btn btn-secondary"
                      onClick={() => handleCopy(scannedQRA.merchantAddress, 'recipient')}>
                      {copiedId === 'recipient' ? 'Dirección copiada' : 'Copiar dirección'}
                    </button>
                  </details>
                  <p className="subtext">
                    Al confirmar, muestra tu vale al comercio para que pueda cobrarlo cuando vuelva la señal.
                  </p>
                </div>
                {statusMsg?.type === 'error' && (
                  <p className="alert alert-error" role="alert">{statusMsg.text}</p>
                )}
                <div className="btn-group">
                  <button className="btn btn-secondary" onClick={() => setStep('boveda')}>
                    Cancelar
                  </button>
                  <button className="btn btn-primary" onClick={handleConfirmarPago}>
                    <ArrowRight size={16} /> Confirmar {formatSoles(scannedQRA.amount)}
                  </button>
                </div>
              </div>
            </FlowDialog>
          )}

          {/* Show Signed QR-B Modal */}
          {step === 'show_qrb' && generatedQRB && (
            <FlowDialog label="Mostrar vale al comercio" onClose={() => setStep('boveda')}>
              <div className="scanner-content qrb-modal-card">
                <div className="qrb-modal-header">
                  <span className="badge">
                    <CheckCircle size={14} /> ¡Vale Firmado sin Señal!
                  </span>
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label="Cerrar código QR"
                    onClick={() => setStep('boveda')}
                  >
                    <X size={20} />
                  </button>
                </div>

                <ExchangeHeading turn="cliente" />

                <div className="qr-wrapper">
                  <QRCodeSVG value={generatedQRB} size={230} level="L" fgColor="#0F172A" marginSize={4} />
                </div>

                <div className="qrb-details">
                  <h2 className="charge-amount">{lastPaidAmount}</h2>
                  <p className="voucher-code" title={generatedQRB}>
                    {generatedQRB.slice(0, 32)}...
                  </p>
                </div>

                <div className="btn-group mt-10">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => handleCopy(generatedQRB, 'qrb-code')}
                  >
                    {copiedId === 'qrb-code' ? <Check size={16} /> : <Copy size={16} />}
                    {copiedId === 'qrb-code' ? 'Copiado' : 'Copiar mi vale'}
                  </button>
                  <button type="button" className="btn btn-primary btn-block" onClick={() => setStep('boveda')}>
                    Volver a mi saldo
                  </button>
                </div>
              </div>
            </FlowDialog>
          )}

          {/* Scanner Modal for QR-A */}
          {scanningQRA && (
            <Suspense fallback={<p role="status" aria-live="polite">Abriendo cámara…</p>}>
              <QRScanner
                title="Escanear el QR del comercio"
                trigger={scanTrigger.current}
                expectedPrefix="SSC"
                onScan={handleScanQRAResult}
                onClose={() => setScanningQRA(false)}
              />
            </Suspense>
          )}

          {/* Client Voucher History */}
          <div className="card history-card">
            <div className="history-header">
              <History size={18} />
              <h4>Vales Emitidos ({history.length})</h4>
            </div>
            {history.length === 0 ? (
              <p className="subtext">Aún no has emitido vales. Aquí podrás volver a ver el QR de los vales pendientes.</p>
            ) : (
              <ul className="history-list">
                {history.map((v) => {
                  const badgeStatus =
                    v.status === 'liquidado'
                      ? 'liquidado'
                      : v.status === 'rechazado'
                      ? 'rechazado'
                      : 'pendiente';
                  const badgeLabel =
                    v.status === 'liquidado'
                      ? 'Liquidado'
                      : v.status === 'rechazado'
                      ? v.error || 'Vencido'
                      : 'Pendiente';

                  return (
                    <li key={v.id} className="history-item">
                      <div className="item-info">
                        <span className="item-merchant">
                          Para: {v.merchant.slice(0, 6)}...{v.merchant.slice(-4)}
                        </span>
                        <span className="item-date">
                          {new Date(v.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <span className={`status-badge status-${badgeStatus}`}>{badgeLabel}</span>
                      </div>
                      <div className="history-right">
                        <span className="item-amount">- {formatSoles(v.amount)}</span>
                        {v.qrString && v.status === 'pendiente' && (
                          <button
                            type="button"
                            className="btn-chip"
                            onClick={() => {
                              setGeneratedQRB(v.qrString!);
                              setLastPaidAmount(formatSoles(v.amount));
                              setStep('show_qrb');
                            }}
                          >
                            <QrCode size={12} /> Ver QR
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <p className="disclaimer-note">
            tPEN (S/) es un activo de prueba sin valor económico en Stellar Testnet (no son soles reales). Las claves
            residen en este navegador solo para la demo.
          </p>
        </>
      )}
    </div>
  );
}
