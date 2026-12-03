import { ReceiptStatus, receiptHeading } from '../components/ReceiptStatus';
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
  fetchVaultFromRelayer,
  parseAmountToStroops,
  formatStroops,
  formatSoles,
  lookupSubmission,
  checkVoucherRedeemedOnChain,
} from '../lib/stellar';
import {
  getLastReceipt,
  type Receipt,
  saveKeys,
  getKeys,
  saveMerchantVoucher,
  getMerchantVouchers,
  hasMerchantVoucher,
  updateMerchantVoucherStatus,
  saveVaultCache,
  getVaultCache,
  KeyRecord,
  VoucherRecord,
  CachedVaultRecord,
} from '../lib/storage';
import {
  encodeSignedQRA,
  decodeQRB,
  verifyVoucherLocally,
  validateVoucherVaultExpiry,
  evaluateClientExposure,
  getVoucherUrgency,
} from '../lib/voucher';
const QRScanner = lazy(() =>
  import('../components/QRScanner').then((m) => ({ default: m.QRScanner }))
);
import {
  Store,
  QrCode,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Clock,
  ExternalLink,
  Camera,
  Coins,
  Copy,
  Check,

  Sparkles,
  X,
} from 'lucide-react';

interface StatusAlert {
  type: 'ok' | 'error' | 'info' | 'warning';
  text: string;
}

const PRESET_AMOUNTS = ['2.00', '5.00', '10.00', '20.00'];
const ACTIVE_QRA_STORAGE_KEY = 'pagoasegurao_active_qra';

function sortMerchantQueue(items: VoucherRecord[]): VoucherRecord[] {
  return [...items].sort((a, b) => {
    const aPending = a.status === 'pendiente' ? 0 : 1;
    const bPending = b.status === 'pendiente' ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    if (aPending === 0) {
      const expDiff = Number(a.expiry) - Number(b.expiry);
      if (expDiff !== 0) return expDiff;
    }
    return b.createdAt - a.createdAt;
  });
}

export default function ComercioScreen({ online }: { online: boolean }) {
  const [keyRecord, setKeyRecord] = useState<KeyRecord | null>(null);
  const keyRecordRef = useRef<KeyRecord | null>(null);
  const syncingRef = useRef<boolean>(false);
  const [balances, setBalances] = useState<AccountBalances | null>(null);
  const [activating, setActivating] = useState<boolean>(false);

  const [merchantName, setMerchantName] = useState('');
  const [amountInput, setAmountInput] = useState<string>('5.00');
  const [generatedQRA, setGeneratedQRA] = useState<string | null>(null);
  const [expectedChargeUnits, setExpectedChargeUnits] = useState<bigint | null>(null);

  // Scanner & last received
  const [scanningQRB, setScanningQRB] = useState<boolean>(false);
  const scanTrigger = useRef<HTMLButtonElement>(null);
  const [lastReceived, setLastReceived] = useState<Receipt | null>(null);

  // Queue & sync
  const [queue, setQueue] = useState<VoucherRecord[]>([]);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<StatusAlert | null>(null);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  const refreshMerchantBalances = useCallback(async (pubKey: string) => {
    try {
      const bal = await fetchAccountBalances(pubKey);
      setBalances(bal);
    } catch {
      // Offline — keep last known balances
    }
  }, []);

  const syncQueue = useCallback(
    async (merchantPubKey?: string) => {
      if (syncingRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatusMsg({ type: 'warning', text: 'Sin conexión. Los vales se liquidarán al recuperar señal.' });
        return;
      }

      const freshQueue = sortMerchantQueue(await getMerchantVouchers());
      const pendings = freshQueue.filter((v) => v.status === 'pendiente');
      if (pendings.length === 0) return;

      syncingRef.current = true;
      setSyncing(true);
      setStatusMsg({
        type: 'info',
        text: `Liquidando ${pendings.length} vale(s) en Stellar Testnet (comisión patrocinada por relayer)...`,
      });

      let settledCount = 0;
      let pendingConfirmCount = 0;
      let rejectedCount = 0;
      let networkFailCount = 0;

      try {
        for (const v of pendings) {
          try {
            if (v.txHash) {
              const submission = await lookupSubmission(v.txHash);
              if (submission.status === 'SUCCESS') {
                await updateMerchantVoucherStatus(v.id, 'liquidado', v.txHash);
                settledCount++;
              } else if (submission.status === 'FAILED') {
                await updateMerchantVoucherStatus(v.id, 'rechazado', v.txHash, 'La red rechazó la operación.');
                rejectedCount++;
              } else if (v.submissionExpiresAt && submission.latestLedgerCloseTime > v.submissionExpiresAt &&
                         await checkVoucherRedeemedOnChain(v.signer, v.nonce) === false) {
                // Leave the expired attempt out of the next submission. Soroban still guards the nonce.
                await updateMerchantVoucherStatus(v.id, 'pendiente', null);
                if (BigInt(submission.latestLedgerCloseTime) >= BigInt(v.expiry)) {
                  await updateMerchantVoucherStatus(v.id, 'rechazado', undefined, 'El vale venció antes de acreditarse.');
                  rejectedCount++;
                } else {
                  pendingConfirmCount++;
                }
              } else {
                pendingConfirmCount++;
              }
              continue;
            }
            const redeemed = await checkVoucherRedeemedOnChain(v.signer, v.nonce);
            if (redeemed === null) {
              networkFailCount++;
              continue;
            }
            if (redeemed) {
              await updateMerchantVoucherStatus(v.id, 'pendiente', undefined, 'La red registra este identificador como canjeado. Falta el comprobante para atribuir el abono a este vale.');
              pendingConfirmCount++;
              continue;
            }
            await updateMerchantVoucherStatus(v.id, 'pendiente', undefined, undefined, true);
            setQueue((current) => current.map((item) => item.id === v.id
              ? { ...item, submissionStarted: true } : item));
            const res = await fetch('/api/redeem', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                voucher: {
                  signer: v.signer,
                  merchant: v.merchant,
                  amount: v.amount,
                  nonce: v.nonce,
                  expiry: v.expiry,
                },
                signature: v.signature,
              }),
            });

            const data = await res.json();
            if (res.ok && data.ok && data.hash) {
              if (data.status === 'PENDING' || res.status === 202) {
                const expiry = data.submissionExpiresAt;
                await updateMerchantVoucherStatus(
                  v.id, 'pendiente', data.hash, undefined, true,
                  typeof expiry === 'number' && Number.isSafeInteger(expiry) && expiry > 0 ? expiry : undefined
                );
                // Give ledger ~2.5s to confirm from browser without risking Vercel timeout
                await new Promise((r) => setTimeout(r, 2500));
                const confirmed = await lookupSubmission(data.hash);
                if (confirmed.status === 'SUCCESS') {
                  await updateMerchantVoucherStatus(v.id, 'liquidado', data.hash, undefined);
                  settledCount++;
                } else {
                  pendingConfirmCount++;
                }
              } else if (data.status === 'SUCCESS') {
                await updateMerchantVoucherStatus(v.id, 'liquidado', data.hash, undefined);
                settledCount++;
              } else {
                networkFailCount++;
              }
            } else if (data.alreadyRedeemed) {
              await updateMerchantVoucherStatus(v.id, 'pendiente', undefined, 'Identificador canjeado. Falta confirmar el comprobante de este cobro.');
              pendingConfirmCount++;
            } else {
              const errText = data.error || 'El contrato rechazó el vale.';
              if (res.status >= 500) {
                networkFailCount++;
              } else {
                await updateMerchantVoucherStatus(v.id, 'rechazado', typeof data.hash === 'string' ? data.hash : undefined, errText);
                rejectedCount++;
              }
            }
          } catch {
            networkFailCount++;
          }
        }

        const updatedQueue = sortMerchantQueue(await getMerchantVouchers());
        setQueue(updatedQueue);

        const pub = merchantPubKey || keyRecordRef.current?.publicKey;
        if (pub) {
          await refreshMerchantBalances(pub);
        }

        if (settledCount > 0 && rejectedCount === 0 && networkFailCount === 0 && pendingConfirmCount === 0) {
          setStatusMsg({
            type: 'ok',
            text: `¡${settledCount} vale(s) liquidado(s) en Stellar Testnet! Revisa tu saldo en Soles y el enlace al explorador.`,
          });
        } else if (pendingConfirmCount > 0) {
          setStatusMsg({
            type: 'info',
            text: `${settledCount} liquidado(s) y ${pendingConfirmCount} enviado(s) esperando confirmación final en Stellar Testnet.`,
          });
        } else if (rejectedCount > 0) {
          setStatusMsg({
            type: 'warning',
            text: `Sincronización terminada: ${settledCount} liquidado(s), ${rejectedCount} rechazado(s). Revisa el motivo en la cola.`,
          });
        } else if (networkFailCount > 0) {
          setStatusMsg({
            type: 'warning',
            text: 'No se pudo conectar con el relayer. Tus vales siguen seguros en la cola local.',
          });
        }
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [refreshMerchantBalances]
  );

  const syncPendingVouchers = useCallback(async (merchant?: string) => {
    if (!navigator.locks) {
      setStatusMsg({ type: 'warning', text: 'Tus vales están guardados. Abre la app en un navegador con bloqueo entre pestañas para sincronizar.' });
      return;
    }
    await navigator.locks.request('pagoasegurao:merchant-sync:v1', async () => {
      await syncQueue(merchant);
      setQueue(sortMerchantQueue(await getMerchantVouchers()));
    }).catch(() => setStatusMsg({ type: 'error', text: 'No se pudo leer la cola local. Vuelve a abrir la aplicación.' }));
  }, [syncQueue]);

  useEffect(() => {
    async function loadComercio() {
      try {
        let savedKey = await getKeys('merchant');
        if (!savedKey) {
          const kp = randomKeypair();
          savedKey = {
            publicKey: kp.publicKey(),
            secretKey: kp.secret(),
          };
          await saveKeys('merchant', savedKey);
        }
        keyRecordRef.current = savedKey;
        setKeyRecord(savedKey);

        try {
          const savedActive = sessionStorage.getItem(ACTIVE_QRA_STORAGE_KEY);
          if (savedActive) {
            const parsed = JSON.parse(savedActive) as { merchant?: string; qrA?: string; expectedUnits?: string };
            if (parsed.merchant === savedKey.publicKey && parsed.qrA && parsed.expectedUnits) {
              setGeneratedQRA(parsed.qrA);
              setExpectedChargeUnits(BigInt(parsed.expectedUnits));
            }
          }
        } catch {
          // Ignore invalid sessionStorage entry
        }

        const allVouchers = sortMerchantQueue(await getMerchantVouchers());
        setQueue(allVouchers);
        const previousReceipt = await getLastReceipt();
        const latest = allVouchers.reduce<VoucherRecord | undefined>(
          (last, item) => !last || item.createdAt > last.createdAt ? item : last, undefined);
        setLastReceived(previousReceipt ?? (latest ? { id: latest.id } : null));

        if (typeof navigator === 'undefined' || navigator.onLine) {
          await refreshMerchantBalances(savedKey.publicKey);
          if (allVouchers.some((v) => v.status === 'pendiente')) {
            await syncPendingVouchers(savedKey.publicKey);
          }
        }
      } catch (e) {
        setStatusMsg({ type: 'error', text: 'No se pudo abrir el almacenamiento local del comercio. Revisa los permisos del navegador.' });
      }
    }
    loadComercio();
  }, [refreshMerchantBalances, syncPendingVouchers]);

  useEffect(() => {
    if (!queue.some((v) => v.status === 'pendiente')) return;
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [queue]);

  useEffect(() => {
    const handleOnline = () => {
      if (keyRecord) {
        refreshMerchantBalances(keyRecord.publicKey);
        syncPendingVouchers(keyRecord.publicKey);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [keyRecord, refreshMerchantBalances, syncPendingVouchers]);

  const awaitingHash = queue.some(v => v.status === 'pendiente' && v.txHash);
  useEffect(() => {
    if (!online || !awaitingHash) return;
    const timer = window.setTimeout(() => { void syncPendingVouchers(); }, 8000);
    return () => clearTimeout(timer);
  }, [online, awaitingHash, queue, syncPendingVouchers]);

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setStatusMsg({ type: 'info', text: 'Copia manualmente el código mostrado.' });
    }
  };

  const handleActivarComercio = async () => {
    if (!keyRecord) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusMsg({ type: 'error', text: 'Necesitas internet una sola vez para activar tu cuenta de comercio.' });
      return;
    }

    setActivating(true);
    setStatusMsg({
      type: 'info',
      text: 'Activando cuenta de comercio en Stellar Testnet (Friendbot + trustline tPEN)...',
    });

    try {
      const kp = keypairFromSecret(keyRecord.secretKey);
      const result = await activateAccountWithFaucet(kp, false);
      setBalances(result.balances);
      setStatusMsg({
        type: 'ok',
        text: '¡Cuenta de comercio activa con línea de confianza para Soles (tPEN)! Ya puedes cobrar incluso en Modo Avión.',
      });
    } catch (err: unknown) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al activar la cuenta de comercio en testnet.',
      });
    } finally {
      setActivating(false);
    }
  };

  const handleGenerarCobro = (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyRecord) return;

    const units = parseAmountToStroops(amountInput);
    if (!units) {
      setStatusMsg({ type: 'error', text: 'Ingresa un monto válido en Soles (S/).' });
      return;
    }

    let qra: string;
    try {
      qra = encodeSignedQRA(keypairFromSecret(keyRecord.secretKey), units, merchantName);
    } catch (error) {
      setStatusMsg({ type: 'error', text: error instanceof Error ? error.message : 'No se pudo generar el cobro.' });
      return;
    }
    setLastReceived(null);
    setExpectedChargeUnits(units);
    setGeneratedQRA(qra);
    try {
      sessionStorage.setItem(
        ACTIVE_QRA_STORAGE_KEY,
        JSON.stringify({ merchant: keyRecord.publicKey, qrA: qra, expectedUnits: units.toString() })
      );
    } catch {}
    setStatusMsg(null);
  };

  const handleScanQRBResult = async (scannedText: string) => {
    setScanningQRB(false);
    if (!keyRecord || !generatedQRA || !expectedChargeUnits) {
      setStatusMsg({ type: 'error', text: 'Indica primero el monto de este cobro.' });
      return;
    }

    const payload = decodeQRB(scannedText);
    if (!payload) {
      setStatusMsg({ type: 'error', text: 'El código escaneado no es un vale válido de PagoAsegurao (SSV1).' });
      return;
    }

    const duplicate = await hasMerchantVoucher(payload.signerAddress, payload.nonce.toString());
    if (duplicate) {
      setStatusMsg({
        type: 'error',
        text: 'Vale rechazado: este vale ya fue escaneado y guardado en tu cola (doble cobro evitado).',
      });
      return;
    }

    const verification = verifyVoucherLocally(
      TESTNET_CONFIG.contractId,
      payload,
      keyRecord.publicKey,
      expectedChargeUnits
    );

    if (!verification.valid) {
      setStatusMsg({
        type: 'error',
        text: `Vale rechazado: ${verification.error}`,
      });
      return;
    }

    let vaultInfo: CachedVaultRecord | null = (await getVaultCache(payload.signerAddress)) || null;
    let fetchedLiveVault = false;
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const remote = await fetchVaultFromRelayer(payload.signerAddress);
        if (remote.exists && remote.vault) {
          vaultInfo = {
            signer: payload.signerAddress,
            exists: true,
            balance: remote.vault.balance,
            expiresAt: remote.vault.expiresAt,
            maxPerVoucher: remote.vault.maxPerVoucher,
            syncedAt: remote.syncedAt,
          };
          fetchedLiveVault = true;
          await saveVaultCache(vaultInfo);
        }
      } catch {
        // Offline or RPC slow
      }
    }

    // An offline cache can describe an older vault; only a live limit can reject a voucher.
    const currentNowSec = Math.floor(Date.now() / 1000);
    const enforceableVaultExpiry =
      vaultInfo && fetchedLiveVault
        ? BigInt(vaultInfo.expiresAt)
        : undefined;
    const vaultExpiryCheck = validateVoucherVaultExpiry(payload.expiry, enforceableVaultExpiry);
    if (!vaultExpiryCheck.valid) {
      setStatusMsg({
        type: 'error',
        text: `Vale rechazado: ${vaultExpiryCheck.error}`,
      });
      return;
    }

    const existingQueue = await getMerchantVouchers();
    const { exceedingWarning: highRiskWarning } = evaluateClientExposure(
      payload.signerAddress,
      payload.amount,
      existingQueue,
      vaultInfo,
      fetchedLiveVault,
      currentNowSec
    );

    const hexSig = Array.from(payload.signature)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const newVoucher: VoucherRecord = {
      id: `merchant-val-${payload.signerAddress}-${payload.nonce}`,
      signer: payload.signerAddress,
      merchant: keyRecord.publicKey,
      amount: payload.amount.toString(),
      nonce: payload.nonce.toString(),
      expiry: payload.expiry.toString(),
      signature: hexSig,
      status: 'pendiente',
      createdAt: Date.now(),
    };

    const receipt = { id: newVoucher.id, highRiskWarning };
    const saved = await saveMerchantVoucher(newVoucher, receipt);
    if (saved.status === 'over-limit') {
      setStatusMsg({
        type: 'error',
        text: `Este comercio solo puede aceptar ${formatSoles(saved.available)} más en vales pendientes de tu cuenta. Ajusta el monto o usa otro método de pago.`,
      });
      return;
    }
    if (saved.status === 'duplicate') {
      setStatusMsg({ type: 'warning', text: 'Este vale ya está en tu historial de cobros.' });
      return;
    }
    const updatedQueue = sortMerchantQueue(await getMerchantVouchers());
    setQueue(updatedQueue);

    setLastReceived(receipt);

    setGeneratedQRA(null);
    setExpectedChargeUnits(null);
    try {
      sessionStorage.removeItem(ACTIVE_QRA_STORAGE_KEY);
    } catch {}
    setStatusMsg(null);

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      await syncPendingVouchers(keyRecord.publicKey);
    }
  };

  const handleRetryVoucher = async (id: string) => {
    try {
      await updateMerchantVoucherStatus(id, 'pendiente');
    } catch (error: unknown) {
      setStatusMsg({ type: 'error', text: error instanceof Error ? error.message : 'No pudimos reactivar el vale.' });
      return;
    }
    const updated = sortMerchantQueue(await getMerchantVouchers());
    setQueue(updated);
    if (keyRecord) {
      await syncPendingVouchers(keyRecord.publicKey);
    }
  };

  const pendingQueue = queue.filter((v) => v.status === 'pendiente');
  const totalPendiente = pendingQueue.reduce((acc, v) => acc + BigInt(v.amount), 0n);
  const nextPendingUrgency = pendingQueue.length > 0 ? getVoucherUrgency(pendingQueue[0].expiry, nowSec) : null;

  return (
    <div className="comercio-container">
      {/* Status alert banner */}
      {statusMsg && (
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
        </div>
      )}

      {keyRecord && (
        <>
          {/* Merchant Account Activation Warning */}
          {balances && !balances.hasTrustline && (
            <div className="card activation-card">
              <div className="card-header">
                <h3>
                  <Sparkles size={18} className="inline-icon" /> Activa tu cuenta de comercio
                </h3>
                <p>
                  Antes de recibir tu primera liquidación en Soles de prueba (tPEN) en Stellar Testnet, activa tu cuenta
                  (Friendbot + trustline). Solo se hace una vez con internet.
                </p>
              </div>
              <button
                className="btn btn-primary btn-block"
                onClick={handleActivarComercio}
                disabled={activating}
              >
                <RefreshCw size={16} className={activating ? 'spin' : ''} />
                {activating ? 'Activando en Stellar Testnet...' : 'Activar cuenta de comercio en Testnet'}
              </button>
            </div>
          )}

          {lastReceived && <ReceiptStatus receipt={lastReceived}
            voucher={queue.find(v => v.id === lastReceived.id)} online={online} />}

          {/* QR-A Display (shown above form so it fits immediately on screen) */}
          {generatedQRA && (
            <div className="card qra-card">
              <div className="card-header">
                <ExchangeHeading turn="comercio" />
                <h2 className="charge-amount">
                  {expectedChargeUnits ? formatSoles(expectedChargeUnits) : `S/ ${amountInput}`}
                </h2>
              </div>

              <div className="qr-wrapper">
                <QRCodeSVG value={generatedQRA} size={220} level="L" fgColor="#0F172A" marginSize={4} />
              </div>

              <div className="qra-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  ref={scanTrigger}
                  onClick={() => setScanningQRB(true)}
                >
                  <Camera size={18} /> Escanear el vale del cliente
                </button>
                <div className="btn-group">
                  <button
                    type="button"
                    className="btn btn-secondary btn-block"
                    onClick={() => handleCopy(generatedQRA, 'qra-code')}
                  >
                    {copiedId === 'qra-code' ? <Check size={16} /> : <Copy size={16} />}
                    {copiedId === 'qra-code' ? 'Copiado' : 'Copiar código de cobro'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setGeneratedQRA(null);
                      setExpectedChargeUnits(null);
                      try {
                        sessionStorage.removeItem(ACTIVE_QRA_STORAGE_KEY);
                      } catch {}
                    }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Charge Form */}
          {!generatedQRA && <div className="card">
            <div className="card-header">
              <Coins size={20} className="inline-icon" />
              <h3>¿Cuánto vas a cobrar?</h3>
            </div>

            <form id="formulario-cobro" onSubmit={handleGenerarCobro} className="form-vertical">
              <div className="form-group">
                <label htmlFor="merchant-name">Nombre del comercio (opcional)</label>
                <input id="merchant-name" className="input-text" maxLength={24}
                  value={merchantName} onChange={(event) => setMerchantName(event.target.value)} />
              </div>
              <div className="form-group">
                <label htmlFor="charge-amount">Monto en soles de prueba</label>
                <div className="input-with-symbol">
                  <span className="symbol">S/</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    id="charge-amount"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    className="input-text input-large"
                    required
                  />
                </div>
                <div className="preset-chips">
                  {PRESET_AMOUNTS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`preset-chip ${amountInput === preset ? 'active' : ''}`}
                      onClick={() => setAmountInput(preset)}
                    >
                      S/ {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="btn-group">
                <button type="submit" className="btn btn-primary btn-block">
                  <QrCode size={18} /> Mostrar mi QR de cobro
                </button>

              </div>
            </form>
          </div>}

          {/* Header Card */}
          <div className="card merchant-header-card">
            <div className="vault-header">
              <span className="badge badge-merchant">
                <Store size={14} /> Modo Comercio
              </span>
              <div className="address-actions">
                <button
                  type="button"
                  className="btn-chip"
                  aria-label={`Copiar dirección del comercio ${keyRecord.publicKey.slice(0, 6)}…${keyRecord.publicKey.slice(-4)}`}
                  onClick={() => handleCopy(keyRecord.publicKey, 'merchant-addr')}
                  title={keyRecord.publicKey}
                >
                  {keyRecord.publicKey.slice(0, 6)}...{keyRecord.publicKey.slice(-4)}
                  {copiedId === 'merchant-addr' ? <Check size={12} /> : <Copy size={12} />}
                </button>
                <span className="visually-hidden" role="status">
                  {copiedId === 'merchant-addr' ? 'Dirección copiada' : ''}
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

            <div className="merchant-stats-grid">
              <div className="stat-card">
                <span className="stat-label">Saldo en Stellar:</span>
                <span className="stat-value-sm">
                  {balances ? formatSoles(parseAmountToStroops(balances.balance) ?? 0n) : '—'} <small>tPEN</small>
                </span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Pendiente por liquidar:</span>
                <span className="stat-value-sm pending-val">
                  S/ {formatStroops(totalPendiente)} <small>tPEN</small>
                </span>
              </div>
            </div>

            <div className="btn-group mt-10">
              <button
                className="btn btn-primary btn-block"
                onClick={() => syncPendingVouchers(keyRecord.publicKey)}
                disabled={syncing || totalPendiente === 0n}
              >
                <RefreshCw size={15} className={syncing ? 'spin' : ''} />
                {syncing ? 'Liquidando en Stellar...' : 'Cobrar vales pendientes'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => refreshMerchantBalances(keyRecord.publicKey)}
                aria-label="Actualizar saldo"
                title="Actualizar saldo de Stellar Testnet"
              >
                <RefreshCw size={15} />
              </button>
            </div>
          </div>

          {/* Scanner Modal for QR-B */}
          {scanningQRB && (
            <Suspense fallback={<p role="status" aria-live="polite">Abriendo cámara…</p>}>
              <QRScanner
                title="Escanear el vale del cliente"
                trigger={scanTrigger.current}
                expectedPrefix="SSV1."
                onScan={code => { void handleScanQRBResult(code).catch(() => setStatusMsg({ type: 'error', text: 'No pudimos completar la lectura. Revisa el historial antes de reintentar.' })); }}
                onClose={() => setScanningQRB(false)}
              />
            </Suspense>
          )}

          {/* Voucher Queue */}
          <div className="card">
            <div className="history-header">
              <Clock size={18} />
              <h4 tabIndex={-1} id="historial-comercio">Historial de cobros ({queue.length})</h4>
            </div>

            {pendingQueue.length > 0 && nextPendingUrgency && (
              <div className="urgency-banner">
                {pendingQueue.length} vale(s) por liquidar · el más próximo:{' '}
                <strong>Hora del teléfono · {nextPendingUrgency.label}</strong>
              </div>
            )}

            {queue.length === 0 ? (
              <div className="text-center">
                <p className="subtext">Aún no has recibido vales.</p>
                {!generatedQRA && (
                  <a className="btn btn-secondary" href="#formulario-cobro"
                    onClick={(event) => {
                      const amount = document.getElementById('charge-amount');
                      if (amount instanceof HTMLInputElement) {
                        event.preventDefault();
                        amount.focus();
                      }
                    }}>
                    Generar cobro
                  </a>
                )}
              </div>
            ) : (
              <ul className="queue-list">
                {queue.map((v) => {
                  const urgency = v.status === 'pendiente' ? getVoucherUrgency(v.expiry, nowSec) : null;
                  return (
                    <li key={v.id} className="queue-item queue-item-col">
                      <div className="queue-item-top">
                        <div className="queue-item-info">
                          <span className="item-amount">+ {formatSoles(v.amount)}</span>
                          <span className="item-client">
                            De: {v.signer.slice(0, 6)}...{v.signer.slice(-4)} ·{' '}
                            {new Date(v.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {urgency && (
                            <span className={`urgency-badge urgency-${urgency.level}`}>Hora del teléfono · {urgency.label}</span>
                          )}
                        </div>

                        <div className="queue-item-status">
                          <span className={`status-badge status-${v.status}`}>
                            {receiptHeading(v)}
                          </span>
                          {v.txHash && (
                            <a
                              href={`${TESTNET_CONFIG.explorerBase}/tx/${v.txHash}`}
                              target="_blank"
                              rel="noreferrer"
                              className="link-explorer"
                              title="Ver transacción en stellar.expert"
                            >
                              <ExternalLink size={13} /> Ver tx
                            </a>
                          )}
                        </div>
                      </div>

                      {v.status === 'pendiente' && v.error && <p>{v.error}</p>}
                      {v.status === 'rechazado' && v.error && (
                        <div className="voucher-error-row">
                          <span className="voucher-error-text">{v.error}</span>
                          <button
                            type="button"
                            className="btn-chip"
                            onClick={() => handleRetryVoucher(v.id)}
                            disabled={syncing}
                          >
                            Reintentar
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <p className="disclaimer-note">
            El relayer patrocina las comisiones de red al liquidar (fee sponsorship). Activo de prueba tPEN (S/) en
            Stellar Testnet sin valor económico. Asegurado hasta el monto apartado.
          </p>
        </>
      )}
    </div>
  );
}
