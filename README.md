# PagoAsegurao

> **Offline payments in Peruvian Soles (`S/` · `tPEN`) on Stellar Testnet.** A customer pre-funds a Soroban smart-contract vault (`open_vault`) before losing cell signal. Offline (Airplane Mode on both phones), the merchant displays a signed charge QR (`QR-A` · `SSC2`/`SSC3`), the customer signs a 161-byte canonical Ed25519 voucher (`QR-B` · `SSV1`), and the merchant verifies it locally and stores it atomically in IndexedDB. Once signal returns, a fee-sponsoring relayer settles the voucher on Stellar Testnet (`redeem`), paying the merchant from the locked vault.

**Eslogan:** *"Tu pago, asegurao, con o sin señal"* (asegurado hasta el monto apartado).  
**Competencia:** Buildathon Stellar Codember Perú 2026.  
**App en vivo (HTTPS / PWA):** https://pagoasegurao.vercel.app  
**Red:** Exclusivamente Stellar Testnet (nunca mainnet).

---

## 1. Problema que resuelve

En ferias itinerantes, mercados de abastos, transporte público y zonas rurales del Perú, la señal móvil se corta justo al momento de cobrar. Las billeteras digitales tradicionales fallan sin conexión, obligando a volver al efectivo o perdiendo ventas.

**Usuario objetivo:** pequeños comercios peruanos (ferias, puestos de mercado, buses) y compradores que pagan en **Soles (`S/`)** y sufren cortes de señal.

---

## 2. Solución y flujo de extremo a extremo

**PagoAsegurao** permite cobrar y pagar en **Soles de prueba (`S/` · `tPEN`)** sin conexión a internet, manteniendo el pago **asegurado hasta el monto apartado** en una bóveda del contrato Soroban:

1. **Fase Online (preparación):** el cliente activa su cuenta en Stellar Testnet, recibe `S/ 200.00` (`200 tPEN` de prueba) y aparta fondos en el contrato Soroban (`open_vault`), fijando vigencia y tope máximo por compra (`max_per_voucher`). El comercio activa su cuenta y trustline `tPEN` una sola vez.
2. **Fase Offline (Modo Avión en ambos teléfonos):**
   - El comercio ingresa el monto en Soles (ej. `S/ 5.00`) y su nombre opcional, generando un **QR-A firmado** (`SSC2.` / `SSC3.`) que autentica comercio, monto y límite de exposición (`S/ 50.00`).
   - El cliente escanea **QR-A**, revisa el comercio y el monto, valida su saldo disponible y exposición acumulada, firma un vale Ed25519 localmente y muestra **QR-B** (`SSV1.`, 208 caracteres).
   - El comercio escanea **QR-B**, verifica criptográficamente la firma Ed25519, el receptor, el monto, duplicados y el tope de exposición (`S/ 50.00`) en una sola transacción de IndexedDB — todo **sin señal** — mostrando **Vale guardado**.
3. **Fase Online (al recuperar señal):**
   - La PWA del comercio detecta el regreso de conexión (con bloqueo entre pestañas `navigator.locks`) y sincroniza automáticamente la cola con el relayer (`POST /api/redeem`).
   - El relayer patrocina las comisiones de red (*fee sponsorship*) y ejecuta `redeem` en Soroban. El comprobante pasa por **Confirmando cobro** hasta **Cobro acreditado** al confirmarse en el ledger.
   - Al vencer la bóveda, el cliente ejecuta `close_vault` y recupera el saldo no gastado.

```
FASE ONLINE (con señal)
  Cliente  ──> open_vault(monto S/, vencimiento, tope_por_vale) ──> Contrato Soroban
  Comercio ──> activa trustline tPEN (una sola vez)

FASE OFFLINE (Modo Avión / Sin Señal)
  Comercio ────── QR-A (SSC2/SSC3 cobro firmado en S/) ──> Cliente
  Comercio <───── QR-B (SSV1 vale Ed25519, 161B msg) ───── Cliente
  [Comercio verifica firma Ed25519 + exposición <= S/ 50 y guarda en IndexedDB]

FASE ONLINE (liquidación al volver señal)
  Comercio ──> Relayer (/api/redeem, patrocina fees) ──> Contrato Soroban (redeem)
  Contrato ──> Transfiere tPEN (S/) de la bóveda al Comercio (finalidad ~5s)
  Cliente  ──> close_vault() al vencer ──> recupera saldo restante
```

> **Sobre `tPEN` (`S/`):** `tPEN` es un activo de prueba sin valor económico emitido en Stellar Testnet y envuelto con su Stellar Asset Contract (SAC) para representar **Soles peruanos (`S/`)** en la demo. **No maneja dinero real, no son soles bancarios ni es un token especulativo.** El contrato recibe la dirección del token al inicializarse, por lo que podría operar con USDC u otra stablecoin regulada en Stellar sin cambiar su lógica.

---

## 3. Despliegue verificado en Stellar Testnet

Todos los contratos y transacciones están desplegados y verificables en **Stellar Testnet (Protocol 30)**:

| Recurso | ID / Hash | Explorador (`stellar.expert`) |
|---|---|---|
| **Contrato `PagoAsegurao` (`tPEN`)** | `CBN3IA2RTALIPVI6MJYTKZF7WZ27INFDBCGGHLJJM4BTXXB5YGA7OURH` | [Ver contrato](https://stellar.expert/explorer/testnet/contract/CBN3IA2RTALIPVI6MJYTKZF7WZ27INFDBCGGHLJJM4BTXXB5YGA7OURH) |
| **Token `tPEN` — Soles de prueba (SAC)** | `CDUBDTM5Z3Y3OKKQ5BIKEP4XHW2WTHS6AUB4N2LMN6TOZQDAL2WPX5HF` | [Ver token SAC](https://stellar.expert/explorer/testnet/contract/CDUBDTM5Z3Y3OKKQ5BIKEP4XHW2WTHS6AUB4N2LMN6TOZQDAL2WPX5HF) |
| **Emisor `tPEN`** | `GDX4ZNACYNYJFY2QK6P7BKSF5UTDUYFY6J5VLRHMEN2H76KSN6N3AWYL` | [Ver cuenta](https://stellar.expert/explorer/testnet/account/GDX4ZNACYNYJFY2QK6P7BKSF5UTDUYFY6J5VLRHMEN2H76KSN6N3AWYL) |
| **Relayer (Fee Sponsor)** | `GDTAPYWCT4VCDKAQ7NUI6E5NQ6DYXDX5AV7OUF7ACQ6JO575ZMRPKBQV` | [Ver cuenta](https://stellar.expert/explorer/testnet/account/GDTAPYWCT4VCDKAQ7NUI6E5NQ6DYXDX5AV7OUF7ACQ6JO575ZMRPKBQV) |
| **Tx `open_vault` (`S/ 100.00`)** | `68bf3d6d...54c862f7f` | [Ver transacción](https://stellar.expert/explorer/testnet/tx/68bf3d6d1a421160da42c040cbde3e2ece4c4ef643c29708221a60a54c862f7f) |
| **Tx `redeem` patrocinado (`S/ 15.00`)** | `5a821132...cfcfa9144` | [Ver transacción](https://stellar.expert/explorer/testnet/tx/5a8211322cfae48ed1a68b12dc8002a5cb8bc7cae97e8ca3f66b19ccfcfa9144) |
| **Tx `top_up` (`+S/ 15.00`)** | `c536e39d...1f035ecc` | [Ver transacción](https://stellar.expert/explorer/testnet/tx/c536e39d3e7fe315ed020319f17f0b04ff36460427d999ffdd31393e1f035ecc) |
| **Tx `close_vault` (reembolso `S/ 80.00`)** | `424447e8...2573737` | [Ver transacción](https://stellar.expert/explorer/testnet/tx/424447e88907b55f44e5e2f6a0989462547f3a6585f7218b6a434c1842573737) |
| **Usuario Demo `GUSTAVO` (Bóveda `S/ 100`)** | `GAUFX5RYTKYY4BLNGQADHVXGP5NAJRJ2EF2WQT5O2XORF2GAZWESTIWT` | [Ver cuenta](https://stellar.expert/explorer/testnet/account/GAUFX5RYTKYY4BLNGQADHVXGP5NAJRJ2EF2WQT5O2XORF2GAZWESTIWT) |
| **Usuario Demo `CARLOS` (Bóveda `S/ 100`)** | `GBFAXKESSKU5YIRYX7JMXNEXIFIKHD7RLOUBBKTJTKMJJM4AJJTXGZ3Z` | [Ver cuenta](https://stellar.expert/explorer/testnet/account/GBFAXKESSKU5YIRYX7JMXNEXIFIKHD7RLOUBBKTJTKMJJM4AJJTXGZ3Z) |
| **Comercio Demo `TIENDA PRUEBA`** | `GDKOQP7XNUONSWZRMGWXGPY4OZHXEIKKIBNWFNCJ45U4VHKNZQR2N7ND` | [Ver cuenta](https://stellar.expert/explorer/testnet/account/GDKOQP7XNUONSWZRMGWXGPY4OZHXEIKKIBNWFNCJ45U4VHKNZQR2N7ND) |

Todos los IDs públicos y hashes están registrados en [`deployments/testnet.json`](deployments/testnet.json).

---

## 4. Arquitectura del sistema

Consulta el [diseño detallado del sistema](docs/architecture.md) (incluye diagrama Mermaid, controles de exposición y máquina de estados del vale).

1. **Contrato Inteligente Soroban (`contracts/pagoasegurao`)** — Rust + `soroban-sdk 29.0.1`, compilado con `stellar contract build` al target `wasm32v1-none` (`8,959 bytes` WASM optimizado):
   - `initialize(token)` / `get_token()`: registra y consulta el SAC de `tPEN` (`AlreadyInitialized = 11`).
   - `open_vault(owner, signer, amount, expires_at, max_per_voucher)`: valida `0 < max_per_voucher <= amount` y `expires_at > now`, bloquea `tPEN` del cliente y extiende el TTL dinámicamente más allá de `expires_at`.
   - `top_up(owner, signer, amount)`: permite al dueño original incrementar el saldo mientras la bóveda esté vigente (`now < expires_at`).
   - `redeem(voucher, signature)`: verifica nonce único (`Used(signer, nonce)`), vigencia estricta (`now < voucher.expiry && voucher.expiry <= vault.expires_at`), tope por vale, firma Ed25519 nativa (`env.crypto().ed25519_verify`) sobre el mensaje canónico de 161 bytes y saldo disponible; permite liquidación fuera de orden, aplica efectos antes de transferir (CEI) y emite evento `Redeemed`.
   - `close_vault(owner, signer)`: exige autorización del dueño original (`vault.owner == owner`) y `now >= expires_at`, eliminando la bóveda y devolviendo el saldo remanente.
   - `get_vault(signer)` y `is_redeemed(signer, nonce)`: lectura del estado on-chain.
   - Códigos de error estables (`#1`–`#11`) traducidos a español claro desde una tabla compartida (`api/_errors.ts`).

2. **Aplicación Móvil PWA (`app/`)** — React 18, TypeScript estricto sin `any`, Vite 5 (code-splitting), `vite-plugin-pwa` (Workbox precaching) y `@stellar/stellar-sdk 17.4.0`:
   - Dos modos en una sola PWA: **Pagar (Cliente)** y **Cobrar (Comercio)**, íntegramente en **Soles (`S/` · `tPEN`)**.
   - Almacenamiento local en IndexedDB v5 (`idb`) con almacenes separados (`client_vouchers`, `merchant_vouchers` con índice único `[signer, nonce]`, `receipts`, `vault_cache`, `keys`, `vault`).
   - Montos representados únicamente en enteros de 7 decimales (`bigint` stroops y cadenas decimales, cero floats).
   - Cuatro estados explícitos del comprobante: **Vale guardado**, **Confirmando cobro**, **Cobro acreditado** y **Cobro rechazado**.
   - Escáner QR accesible (`FlowDialog` + `html5-qrcode`) compatible con iOS Safari y Android Chrome, con recuperación de cámara y entrada manual/portapapeles.

3. **Relayer Serverless (`api/`)** — TypeScript ESM nativo para Vercel (`vercel.json`):
   - `POST /api/redeem`: verifica idempotencia (`is_redeemed`), trustline `tPEN` del comercio, simula en Soroban con reintentos RPC transitorios, traduce errores `#1`–`#11` a español, patrocina comisiones con `RELAYER_SECRET` y responde `HTTP 200 SUCCESS` o `HTTP 202 PENDING` reconciliable en la app.
   - `POST /api/faucet`: fondea cuentas vía Friendbot y emite `S/ 200.00` (`200 tPEN` de prueba) con límite de uso por cuenta e IP.
   - `GET /api/vault/:signer`: simula `get_vault` en Soroban y devuelve balances reales de Horizon.

---

## 5. Cómo ejecutarlo desde cero

### Prerrequisitos
- Node.js v20+ y `pnpm` v9+
- Rust (`rustup`) con target `wasm32v1-none`, `clippy` y `rustfmt`
- Stellar CLI (`stellar 30.x`)

### Pasos

```bash
# 1. Clonar e instalar dependencias JS/TS
git clone https://github.com/vizarreta/pagoasegurao.git
cd pagoasegurao
pnpm install

# 2. Probar, validar y compilar el contrato Soroban (22 pruebas unitarias)
cargo test --lib
cargo fmt --check
cargo clippy --lib --tests -- -D warnings
stellar contract build

# 3. Verificar el vector criptográfico compartido Rust <-> TypeScript y tests de la app (9 suites/tests)
pnpm verify:vector
pnpm test:app

# 4. (Opcional) Desplegar un entorno fresco en Stellar Testnet y generar .env local
pnpm setup:testnet

# 5. Ejecutar la suite E2E de 12 escenarios reales contra Stellar Testnet
# (requiere .env con RELAYER_SECRET e ISSUER_SECRET generados en el paso 4)
pnpm test:e2e

# 6. Iniciar la PWA en desarrollo (conectada al relayer real de Stellar Testnet)
pnpm dev

# 7. Compilar la PWA de producción con Service Worker offline
pnpm build
```

---

## 6. Pruebas verificadas

### Contrato Soroban (`cargo test --lib`) — **22 / 22 pasando** (`clippy`: 0 warnings)
1. `test_happy_path_open_and_redeem`
2. `test_distinct_merchants_redeem_in_reverse_order`
3. `test_double_redeem_fails`
4. `test_invalid_signature_fails`
5. `test_voucher_signed_by_other_key_fails`
6. `test_expired_voucher_fails`
7. `test_wrong_merchant_fails`
8. `test_amount_above_max_per_voucher_fails`
9. `test_insufficient_funds_fails_without_state_change`
10. `test_close_vault_lifecycle`
11. `test_voucher_from_another_contract_fails`
12. `test_shared_test_vector_matches_typescript` (lee directamente `test-vectors/voucher.json`)
13. `test_close_vault_unauthorized_fails`
14. `test_top_up_authorized_and_unauthorized`
15. `test_open_vault_past_expiry_fails`
16. `test_voucher_expiry_after_vault_expiry_fails`
17. `test_open_vault_max_per_voucher_greater_than_amount_fails`
18. `test_open_vault_zero_amount_fails`
19. `test_top_up_after_expiry_fails`
20. `test_top_up_nonexistent_vault_fails`
21. `test_redeem_zero_amount_fails`
22. `test_double_initialize_fails`

### App y Lógica Criptográfica (`pnpm test:app`) — **9 / 9 pasando**
Valida en TypeScript estricto (`node:test` + `tsx`): aritmética exacta en `BigInt` stroops (7 decimales, sin floats), mapeo unificado de errores Soroban `#1`–`#11` (`api/_errors.ts`), codificación compacta base64url `QR-A` (`SSC1.`/`SSC2.`/`SSC3.`) y `QR-B` (`SSV1.`), verificación Ed25519 local offline, límite de exposición acumulada de `S/ 50.00` por cliente y comercio, etiquetas de urgencia y coincidencia byte-a-byte con `contracts/pagoasegurao/test-vectors/voucher.json`.

### Suite End-to-End en vivo (`pnpm test:e2e`) — **12 / 12 pasando en Stellar Testnet (`S/` · `tPEN`)**
Valida en vivo: onboarding cliente y comercio (`/api/faucet` + trustline `tPEN`), `open_vault`, `GET /api/vault/:signer`, flujo offline `QR-A -> QR-B` con verificación Ed25519 local, `POST /api/redeem` patrocinado por relayer, rechazos con mensaje claro en español (doble canje HTTP 409, monto sobre tope `#3`, vale vencido `#2`, firma alterada `#8`), `top_up`, rechazo de cierre anticipado (`#6`) y `close_vault` tras vencimiento con devolución exacta de Soles de prueba.

---

## 7. Integrantes

- **Carlos Adrian Vizarreta Checya** — GitHub: [@vizarreta](https://github.com/vizarreta)
- **Gustavo Alexander Flores Vera** — GitHub: [@Gustavo99400](https://github.com/Gustavo99400)

---

## 8. Uso de IA, código previo y librerías de terceros

- **Código previo:** Ninguno. Todo el código y diseño de **PagoAsegurao** se creó durante el periodo oficial de la Buildathon Stellar Codember Perú 2026 (del 14 de noviembre al 4 de diciembre de 2026). El proyecto no ha participado ni ganado premios en hackatones previas ni ha recibido un Instaward ni financiamiento del Stellar Community Fund (SCF).
- **Uso de IA:** Se utilizaron asistentes de IA (Claude y Gemini/Antigravity) para acelerar la implementación del contrato, pruebas, PWA, relayer y documentación, bajo especificación propia, revisión humana, auditoría de seguridad y pruebas ejecutadas en vivo sobre Stellar Testnet. El desglose completo está en [`docs/ai-usage.md`](docs/ai-usage.md).
- **Librerías open source de terceros:** `soroban-sdk`, `ed25519-dalek`, `@stellar/stellar-sdk`, `react`, `vite`, `vite-plugin-pwa`, `idb`, `html5-qrcode`, `qrcode.react`, `lucide-react`, `buffer`.

---

## 9. Modelo de confianza y limitaciones conocidas

- **Asegurado hasta el monto apartado:** el contrato garantiza que cada vale se pague como máximo una vez (nonce), solo al comercio indicado, sin superar `max_per_voucher` ni el saldo de la bóveda, y que el cliente no pueda retirar fondos antes de `expires_at`.
- **Riesgo residual offline:** sin conexión, comercios distintos no ven la cola de otros comercios, por lo que un cliente deshonesto podría firmar vales que juntos superen el saldo de su bóveda; el contrato liquida conforme llegan y rechaza los excedentes. **Mitigaciones implementadas:** tope por vale (`max_per_voucher`), límite de exposición offline de `S/ 50.00` por cliente y comercio en una sola transacción IndexedDB, libro local reconciliado en la app del cliente, y advertencia en el comercio frente al último saldo sincronizado de la bóveda.
- **Claves en navegador (solo demo/testnet):** las claves Ed25519 viven en IndexedDB para facilitar la demo en dos celulares. En producción se integrarían Passkeys/WebAuthn o hardware seguro.
- **Solo Testnet:** `tPEN` (`S/`) es un activo de prueba sin valor económico. No opera en mainnet ni maneja dinero real.

---

## 10. Entregables y enlaces

- **App desplegada (HTTPS / PWA en producción):** https://pagoasegurao.vercel.app
- **Repositorio público:** https://github.com/vizarreta/pagoasegurao
- **Contrato en Stellar Testnet:** https://stellar.expert/explorer/testnet/contract/CBN3IA2RTALIPVI6MJYTKZF7WZ27INFDBCGGHLJJM4BTXXB5YGA7OURH
- **Token `tPEN` (SAC) en Stellar Testnet:** https://stellar.expert/explorer/testnet/contract/CDUBDTM5Z3Y3OKKQ5BIKEP4XHW2WTHS6AUB4N2LMN6TOZQDAL2WPX5HF
- **Guion del video demo (máx. 3 min):** [`docs/demo-script.md`](docs/demo-script.md)

---

## 11. Licencia

Distribuido bajo licencia **MIT**. Ver [`LICENSE`](LICENSE).
