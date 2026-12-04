# Progreso — PagoAsegurao

## Resumen del Estado de Fases

### Fase 0 — Preparación: COMPLETADA
- Repositorio público configurado con `CLAUDE.md`, `SPEC.md`, `LICENSE` (MIT), `.gitignore`, `.env.example`, `README.md`.
- Entorno verificado: Rust `1.100.0` (target `wasm32v1-none`), Stellar CLI `30.0.1`, Node `v24.16.0`, `pnpm 9.15.9`.

### Fase 1 — Contrato Soroban y Pruebas: COMPLETADA
- Contrato Soroban en `contracts/pagoasegurao/src/lib.rs` (`soroban-sdk 29.0.1`):
  - Bóvedas (`open_vault`, `top_up`, `close_vault`, `get_vault`, `get_token`), vales (`redeem`, `is_redeemed`), autorización de dueño (`Error::Unauthorized = 9`), validación estricta de expiración (`now >= voucher.expiry`, `Error::InvalidExpiry = 10`), validación `max_per_voucher <= amount`, `Error::AlreadyInitialized = 11`, TTL dinámico y eventos `#[contractevent]`.
- **Validación:** `cargo test --lib` (**22/22 pasando**, incluyendo canje en orden inverso y vector compartido leído desde `test-vectors/voucher.json`), `cargo clippy --lib --tests -- -D warnings` (**0 warnings**), `cargo fmt --check` limpio, `stellar contract build` (`8,959 bytes` WASM optimizado), `pnpm test:app` (**9/9 pasando**), `pnpm verify:vector` OK, `pnpm build` OK.

### Fase 2 — Testnet (`tPEN` Soles de prueba) y Vector Compartido: COMPLETADA
- `@stellar/stellar-sdk 17.4.0` (Protocol 30) y vector compartido Rust/TS verificado (`161` bytes canónicos).
- Despliegue real del contrato actualizado (`8,959 bytes` WASM optimizado, sha256 `7aeceb5069d219c74315d72f941ec1cb2e5524a13d22831facd718f1dca4c91d`) en **Soles de prueba (`S/` · `tPEN`, sin valor económico)**:
  - Emisor `tPEN`: `GDX4ZNACYNYJFY2QK6P7BKSF5UTDUYFY6J5VLRHMEN2H76KSN6N3AWYL`
  - Relayer (fee sponsor): `GDTAPYWCT4VCDKAQ7NUI6E5NQ6DYXDX5AV7OUF7ACQ6JO575ZMRPKBQV`
  - SAC `tPEN`: `CDUBDTM5Z3Y3OKKQ5BIKEP4XHW2WTHS6AUB4N2LMN6TOZQDAL2WPX5HF` ([ver en stellar.expert](https://stellar.expert/explorer/testnet/contract/CDUBDTM5Z3Y3OKKQ5BIKEP4XHW2WTHS6AUB4N2LMN6TOZQDAL2WPX5HF))
  - Contrato `PagoAsegurao`: `CBN3IA2RTALIPVI6MJYTKZF7WZ27INFDBCGGHLJJM4BTXXB5YGA7OURH` ([ver en stellar.expert](https://stellar.expert/explorer/testnet/contract/CBN3IA2RTALIPVI6MJYTKZF7WZ27INFDBCGGHLJJM4BTXXB5YGA7OURH))
  - Tx `open_vault` (`S/ 100.00`): [ver tx](https://stellar.expert/explorer/testnet/tx/68bf3d6d1a421160da42c040cbde3e2ece4c4ef643c29708221a60a54c862f7f)
  - Tx `redeem` patrocinado (`S/ 15.00`): [ver tx](https://stellar.expert/explorer/testnet/tx/5a8211322cfae48ed1a68b12dc8002a5cb8bc7cae97e8ca3f66b19ccfcfa9144)

### Fase 3 y 4 — PWA en Soles (`S/`) y Relayer Real: COMPLETADA
- Relayer serverless ESM nativo (`api/`) y PWA offline-first (`app/`) operando 100% en Soles de prueba (`S/` · `tPEN`), con cobros firmados `SSC2`/`SSC3` (con nombre de comercio opcional), límite de exposición offline de `S/ 50.00`, 4 estados visibles del comprobante (`Vale guardado`, `Confirmando cobro`, `Cobro acreditado`, `Cobro rechazado`), reconciliación de envíos pendientes, IndexedDB v5 y accesibilidad mejorada (`FlowDialog` + recuperación de cámara).
- Despliegue público HTTPS sincronizado en Vercel: https://pagoasegurao.vercel.app

### Fase 5 — Casos de Error y Prueba E2E en Soles (`tPEN`): COMPLETADA
- Suite `scripts/test-e2e-api.ts` (`pnpm test:e2e`): **12/12 escenarios reales pasando en Stellar Testnet** (incluyendo `open_vault`, `redeem` patrocinado, doble canje, tope excedido, vale vencido, firma alterada, `top_up` y `close_vault` con devolución exacta de Soles).

### Fase 6 — Entrega Final (viernes 4 dic, 11:59 p. m.): LISTA PARA GRABAR VIDEO Y ENVIAR EN APEX
- [x] Código, contrato `CBN3IA2R...` en Soles (`tPEN`), PWA HTTPS en Vercel, pruebas (`22` Rust + `9` TS + `12` E2E) y documentación completos y subidos a GitHub.
- [x] Integrantes con enlaces a GitHub verificados (`@vizarreta` y `@Gustavo99400`).
- [ ] Grabar video demo (máx. 3 min) siguiendo `docs/demo-script.md` y enviar entrega final en APEX antes del viernes 4 dic, 11:59 p. m.
