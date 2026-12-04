<p align="center">
  <img src="app/public/logo.png" alt="Logo oficial de PagoAsegurao" width="220" />
</p>

# PagoAsegurao

[![Stellar Testnet](https://img.shields.io/badge/Stellar-Testnet-31014B)](deployments/testnet.json)
[![Contrato Soroban](https://img.shields.io/badge/Contrato-Soroban-00FCFF?labelColor=31014B)](contracts/pagoasegurao)
[![PWA desplegada](https://img.shields.io/badge/PWA-Abrir_demo-FDD901?labelColor=31014B)](https://pagoasegurao.vercel.app/)
[![Licencia MIT](https://img.shields.io/badge/Licencia-MIT-475569)](LICENSE)

**Vales de pago por QR sin señal, con liquidación en Stellar al reconectar.**

PagoAsegurao es una PWA para pequeños comercios de ferias y mercados del Perú. El comprador reserva fondos de prueba en una bóveda Soroban. Si se corta la señal, el comercio puede verificar y guardar un vale firmado desde su teléfono. Cuando vuelve la conexión, la app envía el vale a Stellar Testnet para liquidarlo.

## Demo y evidencia en Stellar Testnet

| Recurso | Enlace |
| --- | --- |
| Demo interactiva | [Abrir PagoAsegurao](https://pagoasegurao.vercel.app/) |
| Video de demostración | Pendiente de publicación. [Guion de la demo con dos celulares](docs/demo-script.md) |
| Contrato PagoAsegurao | [Ver en Stellar Expert](https://stellar.expert/explorer/testnet/contract/CBN3IA2RTALIPVI6MJYTKZF7WZ27INFDBCGGHLJJM4BTXXB5YGA7OURH) |
| Activo de prueba `tPEN` | [Ver Stellar Asset Contract](https://stellar.expert/explorer/testnet/contract/CDUBDTM5Z3Y3OKKQ5BIKEP4XHW2WTHS6AUB4N2LMN6TOZQDAL2WPX5HF) |
| Apertura de bóveda | [Transacción `open_vault` por 100 tPEN](https://stellar.expert/explorer/testnet/tx/68bf3d6d1a421160da42c040cbde3e2ece4c4ef643c29708221a60a54c862f7f) |
| Cobro acreditado | [Transacción `redeem` por 15 tPEN](https://stellar.expert/explorer/testnet/tx/5a8211322cfae48ed1a68b12dc8002a5cb8bc7cae97e8ca3f66b19ccfcfa9144) |
| Código del contrato | [`contracts/pagoasegurao/`](contracts/pagoasegurao) |

## El problema

En una feria, un corte de señal puede interrumpir una venta justo al momento de pagar. El comerciante tiene que esperar, pedir otro medio de pago o perder la venta. PagoAsegurao permite aceptar un vale verificable en ese momento y tramitar el abono cuando el comercio recupera internet.

## Cómo funciona

1. **Antes del corte.** Abre la [demo interactiva](https://pagoasegurao.vercel.app/) con conexión en ambos teléfonos. El cliente activa su cuenta, recibe `tPEN` y abre una bóveda con un monto, un vencimiento y un tope por vale. El comercio activa su cuenta y habilita la recepción de `tPEN`.
2. **Sin conexión.** Activa el modo avión en ambos teléfonos. En **Cobrar**, el comercio muestra un QR con el importe. En **Pagar**, el cliente escanea el cobro, verifica el monto, firma un vale con **Ed25519** y muestra un segundo QR.
3. **Recepción local.** El comercio escanea el vale, comprueba la firma, el destinatario, el importe y los límites locales. Si lo acepta, lo guarda en **IndexedDB** y muestra **Vale guardado**. Puedes recargar la app del comercio para comprobar que el vale sigue en el historial.
4. **Liquidación.** Al reconectar el comercio, el **relayer** envía la transacción y paga la comisión de red. Soroban verifica el vale y transfiere `tPEN` desde la bóveda si se cumplen las condiciones del canje.

**Vale guardado → Confirmando cobro → Cobro acreditado o Cobro rechazado.** El comercio puede dar por acreditado un cobro cuando la red confirma la transferencia.

## Qué aporta PagoAsegurao

| Decisión | Qué aporta |
| --- | --- |
| **Límite offline de S/ 50** | La PWA limita el total de vales pendientes vigentes por cliente y comercio. El cliente lo comprueba antes de firmar un cobro con QR firmado y el comercio vuelve a comprobarlo al guardar. En el comercio, la comprobación y la escritura se realizan en la misma transacción de IndexedDB. |
| **Canje fuera de orden** | Soroban registra cada canje por el par `(firmante, nonce)`. Dos vales distintos pueden liquidarse en distinto orden de emisión si siguen vigentes y hay saldo suficiente. El mismo vale solo puede acreditarse una vez. |
| **Confirmación verificable** | El relayer patrocina la comisión y la app distingue un vale recibido localmente de un abono confirmado en Stellar Testnet. |
| **Importes exactos** | La PWA y el contrato representan los importes en unidades enteras (*stroops*). La API transporta los valores monetarios como cadenas decimales. |

El límite de S/ 50 se aplica a la exposición que conoce cada comercio. Dos comercios desconectados pueden aceptar vales distintos que, en conjunto, superen el saldo de la bóveda. Soroban comprueba el saldo al liquidar y rechaza el canje cuando los fondos son insuficientes. **La demo opera exclusivamente en Testnet con `tPEN`, un activo de prueba sin valor monetario.** Las claves de la demo se guardan en el navegador.

## Arquitectura y uso de Stellar

| Componente | Tecnología | Responsabilidad |
| --- | --- | --- |
| [PWA](app) | React, TypeScript, Vite, IndexedDB y service worker | Genera y escanea los QR, firma y verifica vales localmente, guarda la cola y actualiza el comprobante al reconectar. |
| [Relayer y API](api) | TypeScript, Stellar SDK y Vercel | `POST /api/redeem` comprueba el canje previo, simula la operación y patrocina la comisión. `POST /api/faucet` prepara cuentas y fondos de prueba. `GET /api/vault/:signer` consulta la bóveda y los saldos. |
| [Contrato Soroban](contracts/pagoasegurao) | Rust y Soroban SDK | `open_vault` reserva fondos, `top_up` amplía la reserva, `redeem` valida firma, destinatario, nonce, vencimiento, tope y saldo, y `close_vault` devuelve el remanente después del vencimiento. |
| [Despliegue Testnet](deployments/testnet.json) | Stellar Testnet, RPC, Horizon y Stellar Asset Contract | Identifica el contrato, el activo `tPEN` y las transacciones públicas del despliegue. |

[Diseño técnico y diagrama de componentes](docs/architecture.md)

## Cómo ejecutar localmente

### 1. Instalar y abrir la PWA

Requisitos para la app: **Node.js 20 o superior** y **pnpm 9.15.9**, la versión declarada en `package.json`.

```bash
git clone https://github.com/vizarreta/pagoasegurao.git
cd pagoasegurao
pnpm install --frozen-lockfile
pnpm dev
```

Abre [http://localhost:5173](http://localhost:5173). Vite sirve la PWA y conecta las rutas `/api/*` con los handlers locales. Para ejecutar el flujo completo con esos handlers, configura las credenciales de Testnet en el paso siguiente. Para la demo con dos celulares, usa la URL HTTPS desplegada.

### 2. Configurar Testnet para ejecutar el flujo completo

Si ya tienes un entorno de Testnet, copia `.env.example` a `.env` en la raíz. Usa **uno** de estos comandos según tu terminal:

```bash
cp .env.example .env
```

```powershell
Copy-Item .env.example .env
```

| Variable | Valor o función |
| --- | --- |
| `RELAYER_SECRET` | Clave secreta Testnet de la cuenta que patrocina las comisiones. Necesaria para liquidar. |
| `ISSUER_SECRET` | Clave secreta Testnet del emisor de `tPEN`. Necesaria para emitir fondos de prueba desde el faucet. |
| `CONTRACT_ID`, `TOKEN_CONTRACT_ID`, `TOKEN_ISSUER` | Identificadores públicos del contrato, el SAC y el emisor. El backend incluye valores predeterminados para el despliegue del repositorio. Para otro despliegue, usa los identificadores correspondientes y sincroniza la configuración pública que lee la PWA. |
| `STELLAR_RPC_URL`, `STELLAR_HORIZON_URL` | Endpoints de Testnet. El backend incluye valores predeterminados. |
| `STELLAR_NETWORK_PASSPHRASE`, `ASSET_CODE` | `Test SDF Network ; September 2015` y `tPEN`. |

Mantén las claves en `.env` o en el entorno del servidor. Nunca las subas al repositorio ni las expongas como variables `VITE_*`.

Para crear o actualizar un entorno de prueba propio, instala **Rust**, el target WASM y **Stellar CLI**. Ejecuta desde la raíz:

```bash
rustup target add wasm32v1-none
stellar contract build
pnpm setup:testnet
pnpm dev
```

`pnpm setup:testnet` realiza operaciones en Stellar Testnet y escribe la configuración pública del despliegue y el archivo `.env` local. Guarda una copia de tu `.env` si ya tienes credenciales que quieras conservar.

### 3. Ejecutar pruebas y compilar

```bash
cargo test --lib
pnpm verify:vector
pnpm test:app
pnpm build
```

| Comando | Qué comprueba |
| --- | --- |
| `cargo test --lib` | Firma, vencimiento, saldo, doble canje y liquidación en orden inverso. La prueba `test_distinct_merchants_redeem_in_reverse_order` acredita primero el segundo vale de un mismo cliente y comprueba ambos abonos. |
| `pnpm verify:vector` | Coincidencia entre Rust y TypeScript para la representación y firma del vale. |
| `pnpm test:app` | Aritmética entera, codificación QR, validación local y cálculo de exposición. |
| `pnpm build` | Compilación de producción de la PWA y generación del service worker. |

Con el entorno Testnet configurado, ejecuta también la suite de integración. Esta prueba envía transacciones en la red de pruebas:

```bash
pnpm test:e2e
```

## Equipo y licencia

Proyecto presentado en **Buildathon Stellar Codember Perú 2026**.

- **Carlos Adrian Vizarreta Checya** ([GitHub](https://github.com/vizarreta))
- **Gustavo Alexander Flores Vera** ([GitHub](https://github.com/Gustavo99400))

El equipo desarrolló PagoAsegurao durante la edición 2026 de la Buildathon. La declaración del proyecto registra el uso de asistentes de IA, las dependencias de terceros y el alcance del trabajo. [Declaración de uso de IA y dependencias](docs/ai-usage.md)

Distribuido bajo la [licencia MIT](LICENSE).
