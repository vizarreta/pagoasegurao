import { VercelRequest, VercelResponse } from '@vercel/node';
import { Keypair } from '@stellar/stellar-sdk';

export interface ServerDemoProfile {
  id: 'gustavo' | 'carlos' | 'tienda_prueba';
  name: string;
  role: 'cliente' | 'comercio';
  publicKey: string;
  secretKey: string;
  initialVaultBalance?: string;
}

function buildProfile(
  id: ServerDemoProfile['id'],
  name: string,
  role: ServerDemoProfile['role'],
  rawSecret: string | undefined,
  initialVaultBalance?: string
): ServerDemoProfile | null {
  const secret = (rawSecret || '').trim();
  if (!secret) return null;
  try {
    const kp = Keypair.fromSecret(secret);
    return {
      id,
      name,
      role,
      publicKey: kp.publicKey(),
      secretKey: kp.secret(),
      ...(initialVaultBalance ? { initialVaultBalance } : {}),
    };
  } catch {
    return null;
  }
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Método no permitido' });

  // Zero-value Stellar Testnet demo accounts for GUSTAVO, CARLOS, and TIENDA PRUEBA
  const profiles: Record<string, ServerDemoProfile> = {};
  const gustavo = buildProfile('gustavo', 'GUSTAVO', 'cliente', process.env.DEMO_GUSTAVO_SECRET, '1000000000');
  const carlos = buildProfile('carlos', 'CARLOS', 'cliente', process.env.DEMO_CARLOS_SECRET, '1000000000');
  const tienda = buildProfile('tienda_prueba', 'TIENDA PRUEBA', 'comercio', process.env.DEMO_TIENDA_SECRET);

  if (gustavo) profiles.gustavo = gustavo;
  if (carlos) profiles.carlos = carlos;
  if (tienda) profiles.tienda_prueba = tienda;

  return res.status(200).json({
    ok: true,
    network: 'testnet',
    profiles,
  });
}
