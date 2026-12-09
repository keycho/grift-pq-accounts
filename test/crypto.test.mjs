import test from 'node:test';
import assert from 'node:assert/strict';
import * as mldsa from '../src/mldsa.js';
import * as P from '../src/protocol.js';
import * as C from '../src/client.js';
import { SEED } from './helpers.mjs';

const WHERE = { chainId: 46630, account: '0x1111111111111111111111111111111111111111', epoch: 3 };
const PAY = { grantId: '0x' + '22'.repeat(32), token: '0x3333333333333333333333333333333333333333', to: '0x4444444444444444444444444444444444444444', amount: 1500000n, deadline: 1800000000 };
const GRANT = { grantId: '0x' + '22'.repeat(32), operatorKeyHash: '0x' + '55'.repeat(32), token: '0x3333333333333333333333333333333333333333',
  recipients: ['0x4444444444444444444444444444444444444444', '0x6666666666666666666666666666666666666666'], maxPerPayment: 5000000n, totalAllowance: 50000000n, validAfter: 1700000000, validUntil: 1700604800, deadline: 1800000000 };

test('sizes are those of ML-DSA-65, and a fixed seed gives a fixed key hash', () => {
  const pk = mldsa.publicKeyOf(SEED);
  assert.equal(pk.length, 1952);
  assert.equal(mldsa.expandKey(pk).length, 38112);
  assert.equal(mldsa.keccak(pk), '0x8c0f7ebe11409c42ffd5190e81ac9b0d1f684f6ce233bceeef8bdbccff0c5f59');
  assert.equal(mldsa.keyHashOf(pk), '0x5ba41e8468a0883d3976ac4121305cd3acc65df7b815b16fcd6c107cb90012b8');
});

test('sign and verify round trip; another context, message or key does not verify', () => {
  const pk = mldsa.publicKeyOf(SEED); const msg = mldsa.utf8('a message');
  const sig = mldsa.sign(SEED, msg, P.CTX.operator);
  assert.equal(sig.length, 3309);
  assert.equal(mldsa.verify(pk, msg, P.CTX.operator, sig), true);
  assert.equal(mldsa.verify(pk, msg, P.CTX.owner, sig), false);
  assert.equal(mldsa.verify(pk, mldsa.utf8('a messagf'), P.CTX.operator, sig), false);
  assert.equal(mldsa.verify(mldsa.publicKeyOf(Uint8Array.from(SEED, (x) => x ^ 1)), msg, P.CTX.operator, sig), false);
  const bad = Uint8Array.from(sig); bad[100] ^= 1;
  assert.equal(mldsa.verify(pk, msg, P.CTX.operator, bad), false);
  // hedged by default, deterministic when asked
  assert.notDeepEqual(mldsa.sign(SEED, msg, P.CTX.operator), sig);
  assert.deepEqual(mldsa.sign(SEED, msg, P.CTX.operator, { deterministic: true }), mldsa.sign(SEED, msg, P.CTX.operator, { deterministic: true }));
});

test('the version, domain and contexts are those of v2', () => {
  assert.equal(P.VERSION, 'grift.world/pq-account/v2');
  assert.equal(P.DOMAIN, '0x5b42769165fe45b56abd252ad5c098aebd60367f3cc4f2fb1cf5e6f6138472a1');
  assert.equal(new TextDecoder().decode(P.CTX.owner), 'grift.world/pq-account/v2/owner');
  assert.equal(new TextDecoder().decode(P.CTX.operator), 'grift.world/pq-account/v2/operator');
  assert.equal(new TextDecoder().decode(P.CTX.recovery), 'grift.world/pq-account/v2/recovery');
  assert.deepEqual({ ...P.KIND }, { grant: 1, revoke: 2, revokeAll: 3, rekeyGrant: 4, rotateOwner: 5, withdraw: 6, cancelRecovery: 7, scheduleRecoveryKey: 8, pay: 16, initiateRecovery: 32 });
});

test('the message encoding is stable for a fixed example', () => {
  const pay = P.message(WHERE, 'pay', 7n, PAY);
  assert.equal(pay.length, 416);
  assert.equal(mldsa.keccak(pay), '0xe98d21eeb216b3da2ccbf70ee6ef271c66f9e12810b11f057547dc7f4064f047');
  // the envelope, word by word: domain, chain id, account, epoch, kind, nonce, deadline, offset of fields
  assert.equal(mldsa.hex(pay).slice(2, 2 + 64 * 8), [
    '5b42769165fe45b56abd252ad5c098aebd60367f3cc4f2fb1cf5e6f6138472a1',
    '000000000000000000000000000000000000000000000000000000000000b626',
    '0000000000000000000000001111111111111111111111111111111111111111',
    '0000000000000000000000000000000000000000000000000000000000000003',
    '0000000000000000000000000000000000000000000000000000000000000010',
    '0000000000000000000000000000000000000000000000000000000000000007',
    '000000000000000000000000000000000000000000000000000000006b49d200',
    '0000000000000000000000000000000000000000000000000000000000000100'].join(''));
  const grant = P.message(WHERE, 'grant', 0n, GRANT);
  assert.equal(grant.length, 672);
  assert.equal(mldsa.keccak(grant), '0x90c7de36a17b789305023f20340a9052f9aa0acd71c7657867295fe097c308a8');
});

test('a message needs a deadline, and every bound field changes the bytes', () => {
  assert.throws(() => P.message(WHERE, 'pay', 7n, { ...PAY, deadline: undefined }), /deadline/);
  assert.throws(() => P.message(WHERE, 'nonsense', 0n, PAY), /no such kind/);
  const base = mldsa.hex(P.message(WHERE, 'pay', 7n, PAY));
  for (const other of [
    P.message({ ...WHERE, chainId: 1 }, 'pay', 7n, PAY), P.message({ ...WHERE, account: '0x' + '9'.repeat(40) }, 'pay', 7n, PAY), P.message({ ...WHERE, epoch: 4 }, 'pay', 7n, PAY),
    P.message(WHERE, 'pay', 8n, PAY), P.message(WHERE, 'pay', 7n, { ...PAY, deadline: PAY.deadline + 1 }), P.message(WHERE, 'pay', 7n, { ...PAY, amount: PAY.amount + 1n }),
    P.message(WHERE, 'pay', 7n, { ...PAY, to: '0x' + '9'.repeat(40) })]) assert.notEqual(mldsa.hex(other), base);
});

test('an authorization checks off chain, and a tampered field is rejected', () => {
  const auth = C.authorize(SEED, WHERE, 'pay', 7n, PAY);
  assert.equal(auth.type, 'grift.world/pq-account-authorization/v2');
  assert.equal(auth.seed, undefined); assert.ok(!JSON.stringify(auth).includes(mldsa.hex(SEED).slice(2)), 'an authorization does not contain the seed');
  assert.deepEqual(C.checkAuthorization(auth), { ok: true });
  assert.deepEqual(C.checkAuthorization(JSON.parse(JSON.stringify(auth))), { ok: true });
  const t = (patch) => C.checkAuthorization({ ...auth, ...patch });
  assert.match(t({ values: { ...auth.values, amount: '1500001' } }).why, /not the encoding of the fields/);
  assert.match(t({ values: { ...auth.values, to: '0x' + '9'.repeat(40) } }).why, /not the encoding of the fields/);
  assert.match(t({ chainId: 1 }).why, /not the encoding of the fields/);
  assert.match(t({ nonce: '8' }).why, /not the encoding of the fields/);
  assert.match(t({ keyHash: '0x' + '11'.repeat(32) }).why, /key hash is not the key's/);
  const sig = auth.signature.slice(0, -2) + (auth.signature.endsWith('00') ? '01' : '00');
  assert.match(t({ signature: sig }).why, /signature does not verify/);
  // a consistent rewrite of fields and message still fails: the signature covers the message
  const forged = { ...auth, values: { ...auth.values, amount: '9999999' } };
  forged.message = mldsa.hex(P.message(WHERE, 'pay', 7n, forged.values));
  assert.match(C.checkAuthorization(forged).why, /signature does not verify/);
});

test('the call an authorization becomes carries the expanded key and the signature', () => {
  const auth = C.authorize(SEED, WHERE, 'pay', 7n, PAY);
  const call = C.callOf(auth);
  assert.equal(call.functionName, 'pay'); assert.equal(call.address, WHERE.account);
  assert.equal(call.args.length, 6);
  assert.equal(call.args[4].length, 2 + 2 * 38112); assert.equal(call.args[5], auth.signature);
});

test('a grant the contract would refuse is refused before signing', () => {
  assert.deepEqual(P.grantProblems(GRANT, { account: WHERE.account }), []);
  assert.ok(P.grantProblems({ ...GRANT, recipients: [] }, { account: WHERE.account }).length > 0);
  assert.ok(P.grantProblems({ ...GRANT, maxPerPayment: 60000000n }, { account: WHERE.account }).length > 0);
  assert.ok(P.grantProblems({ ...GRANT, recipients: [WHERE.account] }, { account: WHERE.account }).length > 0);
  assert.throws(() => C.authorize(SEED, WHERE, 'grant', 0n, { ...GRANT, recipients: [] }), /would be refused/);
});
