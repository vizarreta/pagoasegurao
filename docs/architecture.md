# Arquitectura de PagoAsegurao

PagoAsegurao es una PWA React, TypeScript y Vite para intercambiar vales de pago sin señal y liquidarlos al reconectar. El cliente reserva tPEN en una bóveda Soroban. El comercio verifica y guarda el vale por QR en su teléfono. Stellar Testnet confirma el abono. tPEN representa soles de prueba.

## Componentes

```mermaid
flowchart TD
    Cliente["PWA cliente"]
    Comercio["PWA comercio"]
    Cola["IndexedDB del comercio"]
    Relayer["Relayer en Vercel"]
    Soroban["Contrato Soroban"]
    Token["SAC tPEN"]

    Comercio -->|"QR-A · Solicitud de cobro"| Cliente
    Cliente -->|"QR-B · Vale firmado"| Comercio
    Comercio <-->|"Verificación y persistencia local"| Cola
    Comercio -->|"POST /api/redeem al reconectar"| Relayer
    Relayer -->|"Simula y envía a Stellar Testnet"| Soroban
    Soroban -->|"Transfiere tPEN al comercio"| Token
```

| Componente | Responsabilidad |
| --- | --- |
| PWA cliente | Prepara la bóveda, valida el cobro, firma el vale con Ed25519 y conserva su historial. |
| PWA comercio | Genera el cobro, verifica el vale, lo guarda en IndexedDB y sincroniza los pendientes. |
| Service worker | Mantiene disponibles los recursos de la app para abrirla sin señal después de la primera carga. |
| Relayer | Consulta el canje y la trustline, simula la operación y patrocina la comisión. |
| Soroban y SAC tPEN | Validan la bóveda y el vale. Si el canje es válido, transfieren los fondos de prueba. |

## Flujo de datos

1. **Preparación en línea.** El cliente activa su cuenta de Testnet y abre una bóveda con monto, vencimiento y tope por vale. El comercio activa su cuenta y su trustline de tPEN.
2. **Cobro sin señal.** El comercio muestra QR-A con destinatario y monto. La versión firmada, `SSC2`, incluye el límite de exposición. El cliente también puede leer cobros anteriores `SSC1`.
3. **Emisión sin señal.** El cliente revisa el importe y comprueba su saldo local y los compromisos conocidos con el comercio. Firma un vale y muestra QR-B (`SSV1`). El vale vincula contrato, firmante, destinatario, importe, nonce y vencimiento.
4. **Recepción sin señal.** El comercio comprueba la firma, el destinatario, el monto, los duplicados y su límite de exposición. Persiste el vale en IndexedDB antes de marcarlo como guardado.
5. **Reconexión.** La app envía los vales pendientes al relayer. Stellar comprueba el vencimiento y el saldo disponible y confirma la transferencia o rechaza la operación.

## Relayer

| Endpoint | Función |
| --- | --- |
| `POST /api/redeem` | Consulta si el nonce ya se liquidó, simula `redeem` y patrocina la comisión. Puede devolver un hash con estado pendiente para reconciliarlo después. |
| `GET /api/vault/:signer` | Consulta la bóveda y el saldo disponible. |
| `POST /api/faucet` | Prepara cuentas y entrega fondos de prueba en Testnet. |

Los secretos del relayer y del emisor se configuran en el servidor. Si el resultado de un envío es incierto, la app conserva el intento y consulta la red antes de mostrar un cobro acreditado.

## Contrato Soroban y exposición

| Control | Estado | Comportamiento |
| --- | --- | --- |
| Bóveda y tope por vale | Implementado en Soroban | `open_vault`, `top_up` y `close_vault` administran la reserva. `redeem` valida firma, vencimiento, tope y saldo antes de transferir. |
| Doble canje | Implementado en Soroban | `Used(signer, nonce)` impide acreditar dos veces el mismo vale. Vales distintos pueden liquidarse fuera de orden cuando siguen vigentes y hay saldo para ambos. |
| Exposición offline | Implementado en la PWA | Límite de S/ 50 en vales pendientes vigentes por cliente y comercio. La app estima la vigencia con la hora disponible. El ledger decide el vencimiento definitivo. |
| Secuencias | Propuesta | Firmar una secuencia por bóveda y registrar las utilizadas sin imponer orden de canje. Requiere definir migración y retención. |
| Colateral | Propuesta | Reservar fondos explícitos para compensar conflictos demostrables. Requiere definir evidencia, beneficiario, tope y control de reclamos duplicados. |

Los comercios desconectados conocen sus propias colas. Dos vales distintos pueden superar juntos el saldo de la bóveda y alguno puede ser rechazado al liquidar.

## Estados del vale

| Estado | Qué significa |
| --- | --- |
| **Vale guardado** | El comercio verificó el vale y lo guardó localmente. El abono está pendiente. |
| **Confirmando cobro** | Hay un intento de liquidación cuyo resultado se está comprobando. Un timeout conserva este estado. |
| **Cobro acreditado** | Stellar confirmó la transferencia. El comprobante puede enlazar al hash de la transacción. |
| **Cobro rechazado** | Se obtuvo un fallo definitivo. La interfaz muestra el motivo. |

## Implementación y verificación

- [PWA](../app/src), [relayer](../api), [contrato y pruebas de Soroban](../contracts/pagoasegurao/src) y [configuración pública de Testnet](../deployments/testnet.json).
- La suite local de Soroban incluye una prueba que liquida dos vales de comercios distintos en orden inverso. Para la demo física, comprobar la persistencia tras recargar en modo avión y verificar ambos abonos en el explorador.
