# Guion del video demo — PagoAsegurao

Duración máxima: **3 minutos** (YouTube no listado, Google Drive o Loom con acceso abierto).

## 1. 0:00–0:25 — Problema
- Escena real (feria itinerante, mercado o bus en Perú): un cliente intenta pagar en Soles con una billetera tradicional y falla por falta de señal móvil.
- Mensaje clave: *"Sin señal, se pierde la venta o se vuelve al efectivo. Con PagoAsegurao: tu pago, asegurao, con o sin señal — asegurado hasta el monto apartado."*

## 2. 0:25–0:55 — Idea y arquitectura
- Mostrar el diagrama de [`docs/architecture.md`](architecture.md):
  1. **Online:** el cliente aparta **Soles de prueba (`S/` · `tPEN`, sin valor económico en Stellar Testnet)** en una bóveda del contrato Soroban (`open_vault`) con vencimiento y tope por compra.
  2. **Offline (Modo Avión):** el comercio genera su cobro firmado (`QR-A` · `SSC2`/`SSC3`) -> el cliente escanea, confirma, firma con Ed25519 y muestra su vale (`QR-B` · `SSV1`) -> el comercio verifica firma y exposición (`<= S/ 50`) localmente y lo guarda en IndexedDB (**Vale guardado**).
  3. **Online:** al volver la señal, el relayer patrocina las comisiones (`redeem`) y Soroban acredita los Soles al comercio en ~5 segundos (**Cobro acreditado**).

## 3. 0:55–2:20 — Demo en vivo (dos celulares en https://pagoasegurao.vercel.app, Modo Avión)
- **Preparación online (15s):**
  - **Teléfono 1 — Pestaña `Pagar` (Cliente):** cuenta activa con `S/ 200.00` (`tPEN` de prueba) y bóveda preparada con `S/ 100.00` (tope `S/ 30.00`, vigencia `2 minutos` si desean mostrar también `close_vault` al final).
  - **Teléfono 2 — Pestaña `Cobrar` (Comercio):** cuenta de comercio activada con trustline `tPEN` (saldo `S/ 0.00`).
- **Activar Modo Avión en ambos teléfonos (mostrar píldora naranja `Sin conexión`):**
  - **Comercio:** escribe opcionalmente nombre (ej. *"Bodega Rosa"*), toca `S/ 5.00` y presiona **"Mostrar mi QR de cobro"**.
  - **Cliente:** presiona **"Escanear el QR del comercio"**, escanea `QR-A`, ve *"Para Bodega Rosa · S/ 5.00"*, presiona **"Confirmar S/ 5.00"** y muestra su vale `QR-B` (su saldo disponible baja a `S/ 95.00`).
  - **Comercio:** presiona **"Escanear el vale del cliente"**, escanea `QR-B` y aparece de inmediato el comprobante **"Vale guardado · S/ 5.00 · Cuando vuelva internet, intentaremos cobrarlo."**
- **Desactivar Modo Avión en el teléfono del comercio (píldora verde `En línea`):**
  - La app sincroniza automáticamente con `/api/redeem` (el relayer patrocina la comisión XLM).
  - El comprobante cambia a **"Cobro acreditado · S/ 5.00"**, el saldo en Stellar sube a `S/ 5.00` y se toca **"Ver operación en Stellar"** para mostrar la transacción en `stellar.expert`.
  - *(Opcional con vigencia de 2 min)*: en el teléfono del cliente, tocar **"Cerrar bóveda y recuperar saldo restante"** y mostrar la devolución de `S/ 95.00`.

## 4. 2:20–2:50 — Por qué Stellar
- **Soroban:** contrato compacto (`8.9 KB` WASM) con verificación nativa `ed25519_verify`, prevención de doble canje por nonce y liquidación fuera de orden.
- **Activos locales / SAC:** usa `tPEN` (`S/`) en Testnet (activo de prueba sin valor económico), con arquitectura lista para USDC u otra stablecoin regulada.
- **Fee sponsorship y finalidad:** el comercio cobra sin necesitar XLM; liquidación en ~5 segundos.

## 5. 2:50–3:00 — Límites y siguientes pasos
- Transparencia: claves en navegador solo para demo/testnet; riesgo residual offline acotado con tope por vale y límite de exposición de `S/ 50.00` por comercio.
- Siguientes pasos: Passkeys/WebAuthn o hardware seguro y piloto presencial en ferias locales.
