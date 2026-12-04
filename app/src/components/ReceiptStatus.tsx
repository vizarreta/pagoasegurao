import type { Receipt, Voucher } from '../lib/storage';
import { formatActorDisplay, formatSoles, TESTNET_CONFIG } from '../lib/stellar';

export function receiptHeading(voucher: Voucher) {
  if (voucher.status === 'liquidado') return 'Cobro acreditado';
  if (voucher.status === 'rechazado') return 'Cobro rechazado';
  if (voucher.submissionStarted || voucher.txHash || voucher.error) return 'Confirmando cobro';
  return 'Vale guardado';
}

export function ReceiptStatus({ receipt, voucher, online }: {
  receipt: Receipt;
  voucher?: Voucher;
  online: boolean;
}) {
  if (!voucher) return (
    <section className="card" role="status" aria-live="polite">
      <p>No encontramos este vale, revísalo en tu historial</p>
      <a href="#historial-comercio">Ver historial de cobros</a>
    </section>
  );

  const settled = voucher.status === 'liquidado';
  const rejected = voucher.status === 'rechazado';
  const heading = receiptHeading(voucher);
  const payerLabel = formatActorDisplay(voucher.signer);
  const detail = settled ? `Se sumaron ${formatSoles(voucher.amount)} al saldo en Stellar de la tienda.`
    : rejected ? voucher.error || 'Consulta el motivo en el historial.'
    : voucher.error ? voucher.error : voucher.txHash ? 'La operación se envió. Falta la confirmación de la red.'
    : voucher.submissionStarted ? 'Estamos verificando el resultado del intento de cobro.'
    : online ? 'El abono sigue pendiente de liquidar.' : 'Guardado en caja offline. Cuando vuelva internet se acreditará en Stellar.';

  return (
    <section className="card receipt" data-state={voucher.status} aria-label="Resultado del cobro">
      <div role="status" aria-live="polite" aria-atomic="true">
        <h2>{heading}</h2>
        <strong className="charge-amount">+ {formatSoles(voucher.amount)}</strong>
        <p className="receipt-payer">Cliente: <strong>{payerLabel}</strong></p>
        <p>{detail}</p>

      </div>
      {!settled && !rejected && <details className="receipt-details">
        <summary>Ver detalle del vale</summary>
        <p>Stellar comprobará el vencimiento al liquidar el cobro.</p>
      </details>}
      {!settled && <a href="#historial-comercio">Ver historial de cobros</a>}
      {receipt.highRiskWarning && <p className="warn-line">{receipt.highRiskWarning}</p>}
      {voucher.txHash && <a href={`${TESTNET_CONFIG.explorerBase}/tx/${voucher.txHash}`}
        target="_blank" rel="noreferrer">Ver operación en Stellar</a>}
    </section>
  );
}
