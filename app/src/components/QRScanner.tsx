import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { FlowDialog } from './FlowDialog';
import { decodeQRA, decodeQRB } from '../lib/voucher';
import { Camera, Clipboard, X } from 'lucide-react';

interface QRScannerProps {
  onScan: (decodedText: string) => void;
  onClose: () => void;
  trigger: HTMLElement | null;
  title?: string;
  expectedPrefix?: string;
}

export const QRScanner: React.FC<QRScannerProps> = ({
  onScan,
  onClose,
  trigger,
  title = 'Escanear Código QR',
  expectedPrefix,
}) => {
  const [manualCode, setManualCode] = useState('');
  const manualInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [cameraFailed, setCameraFailed] = useState(false);
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [scanHint, setScanHint] = useState(false);
  const scannerContainerId = 'qr-camera-stream';
  const expectingVoucher = expectedPrefix === 'SSV1.';
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const consumed = useRef(false);
  const closed = useRef(false);

  useLayoutEffect(() => {
    closed.current = false;
    return () => { closed.current = true; };
  }, []);

  const closeScanner = () => {
    closed.current = true;
    onClose();
  };

  function accept(raw: string) {
    if (closed.current) return;
    const code = raw.trim();
    const isCharge = /^SSC[123]\./.test(code);
    const isVoucher = code.startsWith('SSV1.');
    if (expectedPrefix && !(expectingVoucher ? isVoucher : isCharge)) {
      setError(isCharge ? 'Escaneaste un cobro. Pide al cliente que muestre su vale.'
        : isVoucher ? 'Escaneaste un vale. Pide al comercio que muestre su QR de cobro.'
        : 'Usa el código QR que muestra PagoAsegurao en el otro teléfono.');
      return;
    }
    if (consumed.current) return;
    const decoded = expectingVoucher ? decodeQRB(code) : decodeQRA(code);
    if (!decoded) {
      setError('El código está incompleto o no es válido. Vuelve a escanearlo.');
      return;
    }
    consumed.current = true;
    onScanRef.current(code);
  }

  useEffect(() => {
    let active = true;
    let scanner: Html5Qrcode | undefined;
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const start = async () => {
      if (!active) return;
      scanner = new Html5Qrcode(scannerContainerId);
      await scanner.start({ facingMode: 'environment' }, { fps: 10 },
        code => { if (active) accept(code); }, () => {});
    };
    // Defer startup so StrictMode cleanup can cancel before requesting the camera.
    const started = Promise.resolve().then(start).then(() => {
      if (active && !consumed.current) hintTimer = setTimeout(() => setScanHint(true), 3000);
    }).catch((error: unknown) => {
      if (!active) return;
      const message = String(error);
      setCameraFailed(true);
      setError(/NotAllowedError|PermissionDenied|permission denied/i.test(message)
        ? 'Permite el acceso a la cámara en los ajustes del sitio o ingresa el código manualmente.'
        : 'No pudimos iniciar la cámara. Si otra aplicación la está usando, ciérrala y vuelve a intentar.');
    });
    return () => {
      active = false;
      clearTimeout(hintTimer);
      void started.then(async () => {
        if (scanner?.isScanning) await scanner.stop();
      }).catch(() => {});
    };
  }, [expectedPrefix, cameraAttempt]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    accept(manualCode);
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (closed.current) return;
      setManualCode(text);
      accept(text);
    } catch {
      if (!closed.current) setError('No se pudo leer del portapapeles');
    }
  };

  return (
    <FlowDialog label={title} onClose={closeScanner} trigger={trigger}>
      <div className="scanner-content">
        <div className="scanner-header">
          <h3>
            <Camera size={20} className="inline-icon" /> {title}
          </h3>
          <button
            className="btn-icon"
            type="button"
            aria-label="Cerrar escáner"
            onClick={closeScanner}
          >
            <X size={20} />
          </button>
        </div>

        <div id={scannerContainerId} className="scanner-viewport"></div>

        {error && <div role="alert" className="alert alert-warning">{error}</div>}
        {scanHint && !error && <p className="subtext">Centra el QR y mejora la iluminación.</p>}
        {cameraFailed && (
          <div className="btn-group">
            <button type="button" className="btn btn-secondary" onClick={() => {
              setError(null);
              setCameraFailed(false);
              setScanHint(false);
              setCameraAttempt((attempt) => attempt + 1);
            }}>Reintentar cámara</button>
            <button type="button" className="btn btn-secondary" onClick={() => manualInput.current?.focus()}>
              Ingresar código
            </button>
          </div>
        )}

        <div className="scanner-fallback">
          <label htmlFor="manual-qr">Código compartido por el otro teléfono</label>
          <form onSubmit={handleManualSubmit} className="manual-form">
            <input
              id="manual-qr"
              ref={manualInput}
              type="text"
              placeholder={`Ej: ${expectedPrefix || 'SSC1...'}...`}
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              className="input-text"
            />
            <div className="btn-group">
              <button type="button" onClick={handlePaste} className="btn btn-secondary">
                <Clipboard size={16} /> Pegar
              </button>
              <button type="submit" className="btn btn-primary">
                Aceptar
              </button>
            </div>
          </form>
        </div>
      </div>
    </FlowDialog>
  );
};
