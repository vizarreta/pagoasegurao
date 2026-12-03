import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { FlowDialog } from './FlowDialog';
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
  const [error, setError] = useState<string | null>(null);
  const scannerContainerId = 'qr-camera-stream';
  const wrongCode = expectedPrefix === 'SSV1.'
    ? 'Espera a que el cliente confirme el monto y te muestre su vale.'
    : 'Pide al comercio que muestre su QR de cobro.';
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const consumed = useRef(false);

  function accept(raw: string) {
    const code = raw.trim();
    if (!code || (expectedPrefix && !code.startsWith(expectedPrefix))) {
      setError(wrongCode);
      return;
    }
    if (consumed.current) return;
    consumed.current = true;
    onScanRef.current(code);
  }

  useEffect(() => {
    let active = true;
    let scanner: Html5Qrcode | undefined;
    const start = async () => {
      if (!active) return;
      scanner = new Html5Qrcode(scannerContainerId);
      await scanner.start({ facingMode: 'environment' }, { fps: 10 },
        code => { if (active) accept(code); }, () => {});
    };
    // Defer startup so StrictMode cleanup can cancel before requesting the camera.
    const started = Promise.resolve().then(start).catch(() => {
      if (active) setError('No se pudo abrir la cámara. Permite su uso o pega el código del otro teléfono.');
    });
    return () => {
      active = false;
      void started.then(async () => {
        if (scanner?.isScanning) await scanner.stop();
      }).catch(() => {});
    };
  }, [expectedPrefix]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    accept(manualCode);
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setManualCode(text);
      accept(text);
    } catch {
      setError('No se pudo leer del portapapeles');
    }
  };

  return (
    <FlowDialog label={title} onClose={onClose} trigger={trigger}>
      <div className="scanner-content">
        <div className="scanner-header">
          <h3>
            <Camera size={20} className="inline-icon" /> {title}
          </h3>
          <button
            className="btn-icon"
            type="button"
            aria-label="Cerrar escáner"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <div id={scannerContainerId} className="scanner-viewport"></div>

        {error && <div role="alert" className="alert alert-warning">{error}</div>}

        <div className="scanner-fallback">
          <label htmlFor="manual-qr">Código compartido por el otro teléfono</label>
          <form onSubmit={handleManualSubmit} className="manual-form">
            <input
              id="manual-qr"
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
