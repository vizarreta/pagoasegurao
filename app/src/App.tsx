import { useState, useEffect, lazy, Suspense } from 'react';
import { TESTNET_CONFIG } from './lib/stellar';
import { Wifi, WifiOff, User, Store, ExternalLink } from 'lucide-react';
import './App.css';

const ClienteScreen = lazy(() => import('./screens/cliente'));
const ComercioScreen = lazy(() => import('./screens/comercio'));

const ROLE_STORAGE_KEY = 'pagoasegurao_active_role';

export default function App() {
  const [mode, setMode] = useState<'cliente' | 'comercio'>(() => {
    try {
      const saved = localStorage.getItem(ROLE_STORAGE_KEY);
      if (saved === 'cliente' || saved === 'comercio') return saved;
    } catch {}
    return 'cliente';
  });
  const [online, setOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

  const handleSelectMode = (nextMode: 'cliente' | 'comercio') => {
    setMode(nextMode);
    try {
      localStorage.setItem(ROLE_STORAGE_KEY, nextMode);
    } catch {}
  };

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return (
    <div className="app-container">
      {/* Top Bar */}
      <header className="app-header">
        <div className="brand-group">
          <div className="brand-logo">
            <img
              src="/logo-mark.png"
              alt="Emblema PagoAsegurao"
              className="brand-logo-img"
              width={42}
              height={42}
            />
          </div>
          <div className="brand-titles">
            <h1 className="brand-name">
              <span className="brand-pago">Pago</span>
              <span className="brand-asegurao">Asegurao</span>
            </h1>
            <span className="brand-tagline">Tu pago, asegurao, con o sin señal</span>
          </div>
        </div>

        <div role="status" aria-live="polite" className={`connection-pill ${online ? 'online' : 'offline'}`}>
          {online ? (
            <>
              <span className="pulse-dot"></span>
              <Wifi size={14} /> En línea
            </>
          ) : (
            <>
              <WifiOff size={14} /> Sin conexión
            </>
          )}
        </div>
      </header>

      {!online && (
        <p className="offline-guidance">
          {mode === 'comercio'
            ? 'Los vales se guardan y se envían al recuperar la conexión.'
            : 'Puedes pagar sin señal con el saldo que ya apartaste.'}
        </p>
      )}

      {/* Role Navigation Tabs */}
      <nav className="role-nav" aria-label="Elegir rol">
        <button
          className={`nav-btn ${mode === 'cliente' ? 'active' : ''}`}
          aria-pressed={mode === 'cliente'}
          onClick={() => handleSelectMode('cliente')}
        >
          <User size={18} />
          <span>Pagar</span>
        </button>

        <button
          className={`nav-btn ${mode === 'comercio' ? 'active' : ''}`}
          aria-pressed={mode === 'comercio'}
          onClick={() => handleSelectMode('comercio')}
        >
          <Store size={18} />
          <span>Cobrar</span>
        </button>
      </nav>

      {/* Main View */}
      <main className="app-main">
        <Suspense
          fallback={
            <div className="card text-center subtext" role="status" aria-live="polite">
              Cargando…
            </div>
          }
        >
          {mode === 'cliente' ? <ClienteScreen /> : <ComercioScreen online={online} />}
        </Suspense>
      </main>

      {/* Footer */}
      <footer className="app-footer">
        <img src="/logo-mark.png" alt="" className="footer-logo-mark" width={18} height={18} />
        <span>Stellar Testnet · Contrato Soroban </span>
        <a
          href={`${TESTNET_CONFIG.explorerBase}/contract/${TESTNET_CONFIG.contractId}`}
          target="_blank"
          rel="noreferrer"
          className="link-explorer"
        >
          {TESTNET_CONFIG.contractId.slice(0, 6)}...{TESTNET_CONFIG.contractId.slice(-4)}{' '}
          <ExternalLink size={11} />
        </a>
      </footer>
    </div>
  );
}
