import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TESTNET_CONFIG,
  randomKeypair,
  parseAmountToStroops,
  formatStroops,
  formatSoles,
  mapSorobanError,
  buildCanonicalMessage,
  verifySignature,
  registerRuntimeActorName,
  formatActorDisplay,
} from '../stellar';
import { computeClientVaultAccounting, computeMerchantAccounting } from '../accounting';
import { CONTRACT_ERROR_MAP, parseContractError } from '../../../../api/_errors';
import { base64urlEncode, base64urlDecode, generateNonce, generateRequestId } from '../qr';
import {
  encodeQRA,
  encodeSignedQRA,
  decodeQRA,
  encodeQRB,
  decodeQRB,
  verifyVoucherLocally,
  evaluateClientExposure,
  getVoucherUrgency,
} from '../voucher';

describe('Fixed-point BigInt Soles (tPEN) arithmetic', () => {
  it('parses decimal strings into exact 7-decimal stroops without floats', () => {
    assert.equal(parseAmountToStroops('1'), 10_000_000n);
    assert.equal(parseAmountToStroops('5.50'), 55_000_000n);
    assert.equal(parseAmountToStroops('12,3456789'), 123_456_789n);
    assert.equal(parseAmountToStroops('0.0000001'), 1n);
    assert.equal(parseAmountToStroops(' 200.00 '), 2_000_000_000n);
  });

  it('rejects zero, negative, malformed, or >7 decimal inputs', () => {
    assert.equal(parseAmountToStroops('0'), null);
    assert.equal(parseAmountToStroops('0.00'), null);
    assert.equal(parseAmountToStroops('-10'), null);
    assert.equal(parseAmountToStroops('1.12345678'), null);
    assert.equal(parseAmountToStroops('abc'), null);
  });

  it('formats stroops cleanly without float precision loss', () => {
    assert.equal(formatStroops(100_000_000n), '10.00');
    assert.equal(formatStroops(123_456_789n), '12.3456789');
    assert.equal(formatStroops(1n), '0.0000001');
    assert.equal(formatSoles(150_000_000n), `${TESTNET_CONFIG.assetSymbol} 15.00`);
  });
});

describe('Shared Soroban contract error mapping (#1-#11)', () => {
  it('maps every contract error code consistently between API and app', () => {
    for (const [codeStr, expectedMsg] of Object.entries(CONTRACT_ERROR_MAP)) {
      const raw = `Simulation failed: HostError: Error(Contract, #${codeStr})`;
      assert.equal(mapSorobanError(raw), expectedMsg);
      assert.equal(parseContractError(raw).message, expectedMsg);
      assert.equal(parseContractError(raw).code, Number(codeStr));
    }
  });
});

describe('Compact QR encoding and offline Ed25519 voucher verification', () => {
  it('round-trips base64url without padding or unsafe URL characters', () => {
    const sample = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const encoded = base64urlEncode(sample);
    assert.ok(!encoded.includes('+') && !encoded.includes('/') && !encoded.includes('='));
    assert.deepEqual(base64urlDecode(encoded), sample);
    assert.equal(generateRequestId().length, 8);
    assert.notEqual(generateNonce(), generateNonce());
  });

  it('encodes and decodes QR-A (SSC1.) and QR-B (SSV1.) under 300 chars and validates offline', () => {
    const clientKp = randomKeypair();
    const merchantKp = randomKeypair();
    const amount = 150_000_000n; // S/ 15.00
    const futureExpiry = BigInt(Math.floor(Date.now() / 1000) + 3600);

    const qra = encodeQRA(merchantKp.publicKey(), amount);
    assert.ok(qra.startsWith('SSC1.'));
    assert.ok(qra.length < 100);

    const signedCharge = encodeSignedQRA(merchantKp, amount);
    assert.equal(decodeQRA(signedCharge)?.maxOfflineExposure, 500_000_000n);
    assert.equal(decodeQRA(signedCharge)?.amount, amount);
    const namedCharge = encodeSignedQRA(merchantKp, amount, 'Bodega Rosa');
    assert.equal(decodeQRA(namedCharge)?.merchantName, 'Bodega Rosa');
    assert.equal(decodeQRA(namedCharge)?.amount, amount);
    const changedName = namedCharge[81] === 'A' ? 'B' : 'A';
    assert.equal(decodeQRA(namedCharge.slice(0, 81) + changedName + namedCharge.slice(82)), null);
    const changedCharacter = signedCharge[60] === 'A' ? 'B' : 'A';
    assert.equal(decodeQRA(signedCharge.slice(0, 60) + changedCharacter + signedCharge.slice(61)), null);

    const decodedA = decodeQRA(qra);
    assert.ok(decodedA);
    assert.equal(decodedA.merchantAddress, merchantKp.publicKey());
    assert.equal(decodedA.amount, amount);

    const { qrString: qrb } = encodeQRB(
      TESTNET_CONFIG.contractId,
      clientKp,
      decodedA.merchantAddress,
      decodedA.amount,
      futureExpiry
    );
    assert.ok(qrb.startsWith('SSV1.'));
    assert.ok(qrb.length <= 220);

    const decodedB = decodeQRB(qrb);
    assert.ok(decodedB);
    assert.equal(decodedB.signerAddress, clientKp.publicKey());
    assert.equal(decodedB.merchantAddress, merchantKp.publicKey());
    assert.equal(decodedB.amount, amount);

    // Valid check
    const ok = verifyVoucherLocally(TESTNET_CONFIG.contractId, decodedB, merchantKp.publicKey(), amount);
    assert.equal(ok.valid, true);

    // Voucher expiry within vault expires_at passes; exceeding vault expires_at fails
    const withinVault = verifyVoucherLocally(
      TESTNET_CONFIG.contractId,
      decodedB,
      merchantKp.publicKey(),
      amount,
      futureExpiry
    );
    assert.equal(withinVault.valid, true);
    const beyondVault = verifyVoucherLocally(
      TESTNET_CONFIG.contractId,
      decodedB,
      merchantKp.publicKey(),
      amount,
      futureExpiry - 10n
    );
    assert.equal(beyondVault.valid, false);

    // Wrong merchant fails
    const otherMerchant = randomKeypair();
    const wrongMerchant = verifyVoucherLocally(TESTNET_CONFIG.contractId, decodedB, otherMerchant.publicKey(), amount);
    assert.equal(wrongMerchant.valid, false);

    // Wrong charge amount fails
    const wrongAmount = verifyVoucherLocally(TESTNET_CONFIG.contractId, decodedB, merchantKp.publicKey(), 200_000_000n);
    assert.equal(wrongAmount.valid, false);

    // Wrong contractId fails signature verification
    const wrongContract = verifyVoucherLocally(
      'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526',
      decodedB,
      merchantKp.publicKey(),
      amount
    );
    assert.equal(wrongContract.valid, false);

    // Tampered signature fails
    const tamperedPayload = {
      ...decodedB,
      signature: new Uint8Array(decodedB.signature.map((b, idx) => (idx === 0 ? b ^ 0xff : b))),
    };
    const tamperedSig = verifyVoucherLocally(TESTNET_CONFIG.contractId, tamperedPayload, merchantKp.publicKey(), amount);
    assert.equal(tamperedSig.valid, false);
  });

  it('defers the signed deadline to the ledger even if the device clock is ahead', () => {
    const clientKp = randomKeypair();
    const merchantKp = randomKeypair();
    const pastExpiry = BigInt(Math.floor(Date.now() / 1000) - 60);

    const { qrString } = encodeQRB(TESTNET_CONFIG.contractId, clientKp, merchantKp.publicKey(), 50_000_000n, pastExpiry);
    const decoded = decodeQRB(qrString);
    assert.ok(decoded);
    const check = verifyVoucherLocally(TESTNET_CONFIG.contractId, decoded, merchantKp.publicKey(), 50_000_000n);
    assert.equal(check.valid, true);
  });

  it('tracks cumulative offline exposure per client and formats urgency labels safely for short demos', () => {
    const now = 1_700_000_000;
    const exposure = evaluateClientExposure(
      'GCLIENT',
      200_000_000n, // S/ 20
      [
        { signer: 'GCLIENT', amount: '150000000', status: 'pendiente' }, // S/ 15 pending
        { signer: 'GCLIENT', amount: '500000000', status: 'liquidado' }, // ignored
        { signer: 'GOTHER', amount: '900000000', status: 'pendiente' }, // ignored
      ],
      { balance: '300000000', expiresAt: now + 3600 }, // S/ 30 known balance
      false,
      now
    );
    assert.equal(exposure.priorPendingStroops, 150_000_000n);
    assert.equal(exposure.projectedTotalStroops, 350_000_000n);
    assert.ok(exposure.exceedingWarning && exposure.exceedingWarning.includes('acumula'));

    // Stale expired vault cache should not trigger false offline warning
    const currentExposure = evaluateClientExposure('GCLIENT', 150_000_000n, [
      { signer: 'GCLIENT', amount: '450000000', status: 'pendiente', expiry: String(now) },
      { signer: 'GCLIENT', amount: '350000000', status: 'pendiente', expiry: String(now + 1) },
    ], undefined, false, now);
    assert.equal(currentExposure.priorPendingStroops, 350_000_000n);
    assert.equal(currentExposure.projectedTotalStroops, 500_000_000n);

    const staleExposure = evaluateClientExposure(
      'GCLIENT',
      200_000_000n,
      [{ signer: 'GCLIENT', amount: '150000000', status: 'pendiente' }],
      { balance: '100000000', expiresAt: now - 10 },
      false,
      now
    );
    assert.equal(staleExposure.exceedingWarning, undefined);

    assert.equal(getVoucherUrgency(now - 1, now).level, 'expired');
    assert.equal(getVoucherUrgency(now + 90, now).level, 'critical'); // 2-min demo window
    assert.equal(getVoucherUrgency(now + 1800, now).level, 'warn');
    assert.equal(getVoucherUrgency(now + 10000, now).level, 'ok');
  });
});

describe('Cross-language shared test vector', () => {
  it('matches contracts/pagoasegurao/test-vectors/voucher.json', () => {
    const vectorPath = path.resolve(process.cwd(), '..', 'contracts', 'pagoasegurao', 'test-vectors', 'voucher.json');
    const fallbackPath = path.resolve(process.cwd(), 'contracts', 'pagoasegurao', 'test-vectors', 'voucher.json');
    const resolved = fs.existsSync(vectorPath) ? vectorPath : fallbackPath;
    const vector = JSON.parse(fs.readFileSync(resolved, 'utf8'));

    const signerPub = Buffer.from(vector.signer, 'hex');
    const msg = buildCanonicalMessage(
      vector.contract_address,
      signerPub,
      vector.merchant,
      BigInt(vector.amount),
      BigInt(vector.nonce),
      BigInt(vector.expiry)
    );
    assert.equal(msg.length, 161);
    assert.equal(msg.toString('hex'), vector.message_hex);
    assert.equal(verifySignature(signerPub, msg, Buffer.from(vector.signature_hex, 'hex')), vector.expected_valid);
  });
});

describe('Exact client & merchant accounting (GUSTAVO, CARLOS -> TIENDA PRUEBA)', () => {
  it('discounts offline vouchers immediately, avoids double-deduction on settlement, and sums into store register', () => {
    const gustavo = randomKeypair().publicKey();
    const carlos = randomKeypair().publicKey();
    const tienda = randomKeypair().publicKey();
    registerRuntimeActorName(gustavo, 'GUSTAVO', '1000000000');
    registerRuntimeActorName(carlos, 'CARLOS', '1000000000');
    registerRuntimeActorName(tienda, 'TIENDA PRUEBA');

    assert.ok(formatActorDisplay(gustavo).startsWith('GUSTAVO ('));
    assert.ok(formatActorDisplay(carlos).startsWith('CARLOS ('));
    assert.ok(formatActorDisplay(tienda).startsWith('TIENDA PRUEBA ('));

    const expiresAt = 2_000_000_000;
    // 1. GUSTAVO starts with S/ 100.00 in vault, 0 spent
    const gustavoVaultInitial = {
      signer: gustavo,
      owner: gustavo,
      balance: '1000000000',
      onChainBalance: '1000000000',
      initialBalance: '1000000000',
      expiresAt,
      maxPerVoucher: '500000000',
    };
    const startAcct = computeClientVaultAccounting(gustavoVaultInitial, [], 1_000_000_000n);
    assert.equal(startAcct.availableStroops, 1_000_000_000n);
    assert.equal(startAcct.totalSpentStroops, 0n);

    // 2. GUSTAVO pays S/ 15.00 offline to TIENDA PRUEBA
    const vGustavo = {
      id: 'v-gustavo-1',
      signer: gustavo,
      merchant: tienda,
      merchantName: 'TIENDA PRUEBA',
      amount: '150000000',
      nonce: '101',
      expiry: String(expiresAt),
      signature: '00'.repeat(64),
      status: 'pendiente' as const,
      createdAt: 1000,
    };
    const afterOfflineAcct = computeClientVaultAccounting(gustavoVaultInitial, [vGustavo], 1_000_000_000n);
    assert.equal(afterOfflineAcct.availableStroops, 850_000_000n); // S/ 85.00 available
    assert.equal(afterOfflineAcct.pendingSpentStroops, 150_000_000n); // S/ 15.00 pending
    assert.equal(afterOfflineAcct.totalSpentStroops, 150_000_000n); // S/ 15.00 total spent

    // 3. CARLOS also pays S/ 22.50 offline to TIENDA PRUEBA
    const vCarlos = {
      id: 'v-carlos-1',
      signer: carlos,
      merchant: tienda,
      merchantName: 'TIENDA PRUEBA',
      amount: '225000000',
      nonce: '202',
      expiry: String(expiresAt),
      signature: '00'.repeat(64),
      status: 'pendiente' as const,
      createdAt: 1001,
    };

    // Store register while offline (0 on Stellar + S/ 37.50 pending offline = S/ 37.50 total)
    const storeOffline = computeMerchantAccounting('0', [vGustavo, vCarlos]);
    assert.equal(storeOffline.creditedStellarStroops, 0n);
    assert.equal(storeOffline.pendingOfflineStroops, 375_000_000n);
    assert.equal(storeOffline.totalRegisterStroops, 375_000_000n);

    // 4. TIENDA PRUEBA goes online and settles BOTH vouchers (Stellar balance becomes S/ 37.50)
    const vGustavoSettled = { ...vGustavo, status: 'liquidado' as const, txHash: 'abc' };
    const vCarlosSettled = { ...vCarlos, status: 'liquidado' as const, txHash: 'def' };
    const storeSettled = computeMerchantAccounting('37.5000000', [vGustavoSettled, vCarlosSettled]);
    assert.equal(storeSettled.creditedStellarStroops, 375_000_000n); // S/ 37.50 in Stellar
    assert.equal(storeSettled.pendingOfflineStroops, 0n); // S/ 0.00 pending
    assert.equal(storeSettled.totalRegisterStroops, 375_000_000n); // S/ 37.50 total (zero double-count!)

    // 5. GUSTAVO syncs with chain (onChainBalance = S/ 85.00, voucher = liquidado)
    const gustavoVaultSynced = {
      ...gustavoVaultInitial,
      balance: '850000000',
      onChainBalance: '850000000',
    };
    const afterSyncAcct = computeClientVaultAccounting(gustavoVaultSynced, [vGustavoSettled], 1_000_000_000n);
    assert.equal(afterSyncAcct.availableStroops, 850_000_000n); // Still S/ 85.00 (no double deduction!)
    assert.equal(afterSyncAcct.settledSpentStroops, 150_000_000n); // S/ 15.00 settled
    assert.equal(afterSyncAcct.pendingSpentStroops, 0n);
    assert.equal(afterSyncAcct.totalSpentStroops, 150_000_000n); // S/ 15.00 total spent
  });
});
