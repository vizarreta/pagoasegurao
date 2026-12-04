# Uso de IA — PagoAsegurao

Este documento cumple la regla 9 de `CLAUDE.md` y el requisito de transparencia de las bases de la Buildathon Stellar Codember Perú 2026.

## Herramientas utilizadas

- Asistentes de código basados en IA (Claude y Gemini / Antigravity) empleados durante el desarrollo en el periodo oficial de la buildathon (noviembre–diciembre 2026).

## Partes desarrolladas con asistencia de IA

- **Contrato Soroban (`contracts/pagoasegurao/src/lib.rs`)**:
  - Estructuras `Vault`, `Voucher`, `DataKey`, `Error` (`#1`–`#11`) y eventos `#[contractevent]`.
  - Serialización canónica de 161 bytes compatible con `@stellar/stellar-sdk`, verificación nativa Ed25519, control de autorización de propietario (`vault.owner == owner`), validación estricta `now >= voucher.expiry`, cálculo dinámico de TTL y transferencias vía SAC.
- **Pruebas unitarias (`contracts/pagoasegurao/src/test.rs`)**:
  - 22 pruebas unitarias cubriendo flujo feliz, canje de dos comercios en orden inverso, doble canje, firmas inválidas, otra clave, vales vencidos en el timestamp exacto, comercio equivocado, tope por vale, fondos insuficientes, ciclo de vida y autorización de `close_vault`/`top_up`, expiración inválida, vector compartido, `max_per_voucher > amount`, montos cero, `top_up` post-expiración o sobre bóveda inexistente y doble inicialización.
- **Scripts de verificación, despliegue y E2E (`scripts/`)**:
  - `scripts/verify-vector.ts`, `scripts/setup-testnet.ts` y `scripts/test-e2e-api.ts` (12 escenarios reales ejecutados contra Stellar Testnet Protocol 30).
- **Relayer serverless (`api/` y `vercel.json`)**:
  - Implementación real contra Stellar Testnet de `/api/redeem`, `/api/faucet` y `/api/vault/:signer` con patrocinio de comisiones, reintentos transitorios RPC, respuesta `202 PENDING` reconciliable, idempotencia y traducción compartida de errores (`api/_errors.ts`).
- **PWA Frontend (`app/src/`)**:
  - Pantallas Cliente y Comercio conectadas a Stellar Testnet en Soles (`S/` · `tPEN`), polyfill de `Buffer`, aritmética exacta en `BigInt` stroops sin floats, cobros firmados `SSC2`/`SSC3` con nombre de comercio y límite de exposición offline (`S/ 50.00`), IndexedDB v5 transaccional, 4 estados del comprobante (`ReceiptStatus`), diálogos accesibles (`FlowDialog`), `QRScanner` con recuperación de cámara y 9 pruebas unitarias TypeScript (`app/src/lib/__tests__/pagoasegurao.test.ts`).

## Partes elaboradas, auditadas y validadas por el equipo

- **Especificación funcional, diseño de sistema y reglas de ingeniería (`SPEC.md`, `CLAUDE.md`, `docs/architecture.md`, `.agents/skills/pagoasegurao-engineering/SKILL.md`)**:
  - Definición del problema local (pagos sin señal en ferias, mercados, transporte y zonas rurales del Perú), límites de exposición offline, máquina de estados del comprobante y modelo de confianza.
- **Auditoría y validación en vivo**:
  - Revisión de seguridad del contrato, pruebas cruzadas Rust/TypeScript, verificación de cero secretos en el repositorio y validación en vivo sobre `https://pagoasegurao.vercel.app` y `stellar.expert`.
