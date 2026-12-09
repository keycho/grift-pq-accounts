import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, chmodSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createSigner, loadOrCreateToken } from '../src/signer.js';
import * as C from '../src/client.js';
import * as mldsa from '../src/mldsa.js';
import { PINS } from '../src/protocol.js';
import { tmp, posix, SEED } from './helpers.mjs';
import { fakeConn, ACCOUNT, GRANT_ID, SHOP, STRANGER } from './fakechain.mjs';

test('the bearer token: made once in a 0600 file, read back, and refused if empty or readable by others', () => {
  const dir = tmp();
  const empty = join(dir, 'empty'); writeFileSync(empty, '\n', { mode: 0o600 });
  assert.throws(() => loadOrCreateToken(empty), /at least 32/);
  if (posix) { const loose = join(dir, 'loose'); writeFileSync(loose, 'x'.repeat(64), { mode: 0o600 }); chmodSync(loose, 0o644); assert.throws(() => loadOrCreateToken(loose), /readable by other users/); }
  const fresh = join(dir, 'fresh'); const tok = loadOrCreateToken(fresh);
  assert.match(tok, /^[0-9a-f]{64}$/); if (posix) assert.equal(statSync(fresh).mode & 0o777, 0o600);
  assert.equal(loadOrCreateToken(fresh), tok);
  assert.throws(() => createSigner({ token: '', conn: {}, key: {} }), /at least 32/);
});

async function start(extra = {}) {
  const { conn, state, key } = fakeConn();
  const token = 't'.repeat(64);
  const logs = [];
  const signer = createSigner({ conn, key, account: ACCOUNT, grantId: GRANT_ID, token, log: (s) => logs.push(s), ...extra });
  const port = await signer.listen(0);
  const url = `http://127.0.0.1:${port}`;
  const req = (path, { auth = `Bearer ${token}`, body, method } = {}) => fetch(url + path, { method: method || (body !== undefined ? 'POST' : 'GET'), headers: { ...(auth ? { authorization: auth } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, text: await r.text() })).then((r) => ({ ...r, json: JSON.parse(r.text) }));
  return { signer, state, key, token, logs, url, port, req };
}

test('the signer listens on 127.0.0.1 only, and answers 401 without the exact token', async () => {
  const s = await start();
  try {
    assert.equal(s.signer.server.address().address, '127.0.0.1');
    assert.equal((await s.req('/healthz', { auth: null })).status, 200);
    assert.deepEqual((await s.req('/healthz', { auth: null })).json, { ok: true });
    for (const auth of [null, s.token, 'Bearer ', `Bearer ${s.token}x`, `Bearer ${s.token.slice(1)}`, `Bearer ${'u'.repeat(64)}`, `Basic ${s.token}`]) {
      assert.equal((await s.req('/v1/status', { auth })).status, 401, String(auth));
      assert.equal((await s.req('/v1/pay', { auth, body: { to: SHOP, amount: '1' } })).status, 401, String(auth));
    }
    assert.equal((await s.req('/v1/status')).status, 200);
    assert.equal((await s.req('/v1/owner')).status, 404);
    assert.equal(s.state.nonce, 0n);
  } finally { await s.signer.close(); }
});

test('the signer signs a payment the grant allows, refuses the rest, and never returns or logs the key or the token', async () => {
  const s = await start({ limits: { maxPerRequest: '2000000' } });
  try {
    const st = (await s.req('/v1/status')).json;
    assert.equal(st.ok, true); assert.equal(st.maxPerPayment, '2000000'); assert.deepEqual(st.recipients, [SHOP]); assert.equal(st.relays, false);
    assert.equal((await s.req('/v1/pay', { body: 'not json' })).status, 400);
    assert.equal((await s.req('/v1/pay', { body: { to: 'nobody', amount: '1' } })).status, 400);
    assert.equal((await s.req('/v1/pay', { body: { to: SHOP, amount: '0' } })).status, 400);
    assert.equal((await s.req('/v1/pay', { body: { to: STRANGER, amount: '1' } })).json.error, 'recipient-not-allowed');
    assert.equal((await s.req('/v1/pay', { body: { to: SHOP, amount: '2000001' } })).json.error, 'over-payment-limit');
    const paid = await s.req('/v1/pay', { body: { to: SHOP, amount: '1000000' } });
    assert.equal(paid.status, 200); assert.equal(paid.json.signed, true); assert.equal(paid.json.relayed, false);
    const auth = paid.json.authorization;
    assert.deepEqual(C.checkAuthorization(auth), { ok: true });
    assert.equal(auth.kind, 'pay'); assert.equal(auth.account, ACCOUNT); assert.equal(auth.chainId, 31337); assert.equal(auth.nonce, '0');
    assert.equal(auth.values.to, SHOP); assert.equal(auth.values.amount, '1000000'); assert.equal(auth.keyHash, s.key.keyHash);
    const left = auth.values.deadline - Math.floor(Date.now() / 1000);
    assert.ok(left > 60 && left <= 125, `a payment expires in about two minutes (${left} s)`);
    // not on chain yet: a retry does not become a second payment
    const again = await s.req('/v1/pay', { body: { to: SHOP, amount: '1000000' } });
    assert.equal(again.status, 409); assert.equal(again.json.error, 'payment-pending');
    // once the chain has it, the next one is signed with the next nonce
    s.state.nonce = 1n; s.state.spent = 1_000_000n;
    assert.equal((await s.req('/v1/pay', { body: { to: SHOP, amount: '1' } })).json.authorization.nonce, '1');
    s.state.nonce = 2n; s.state.revoked = true;
    assert.equal((await s.req('/v1/pay', { body: { to: SHOP, amount: '1' } })).json.error, 'grant-not-usable');
    const everything = [paid.text, again.text, JSON.stringify(st), s.logs.join('\n')].join('\n');
    assert.ok(!everything.includes(mldsa.hex(SEED).slice(2)), 'the seed is never in a response or a log line');
    assert.ok(!everything.includes(s.token), 'the token is never in a response or a log line');
    assert.ok(s.logs.some((l) => l.startsWith('signed: pay 1000000')));
  } finally { await s.signer.close(); }
});

test('a rate limit and a recipient list tighten the grant locally', async () => {
  const s = await start({ limits: { perMinute: 1, recipients: [STRANGER] } });
  try { assert.equal((await s.req('/v1/pay', { body: { to: SHOP, amount: '1' } })).json.error, 'recipient-not-allowed'); } finally { await s.signer.close(); }
  const r = await start({ limits: { perMinute: 1 } });
  try {
    assert.equal((await r.req('/v1/pay', { body: { to: SHOP, amount: '1' } })).status, 200);
    r.state.nonce = 1n;
    assert.equal((await r.req('/v1/pay', { body: { to: SHOP, amount: '1' } })).json.error, 'rate-limited');
  } finally { await r.signer.close(); }
});

test('an RPC that answers for another chain stops the read, and so any signing', async () => {
  const { conn } = fakeConn({ chainId: 31337, answersChainId: 4663 });
  await assert.rejects(() => C.readAccount(conn, ACCOUNT), /not the configured chain/);
  await assert.rejects(() => C.authorizeNow(conn, SEED, ACCOUNT, 'pay', { grantId: GRANT_ID, to: SHOP, amount: 1n }), /not the configured chain/);
});

test('a masked code hash ignores the immutable slots and nothing else; missing code matches no pin', () => {
  const code = '0x' + 'ab'.repeat(100);
  assert.equal(C.maskedCodeHash(code, [[10, 20]]), C.maskedCodeHash('0x' + 'ab'.repeat(10) + 'cd'.repeat(20) + 'ab'.repeat(70), [[10, 20]]));
  assert.notEqual(C.maskedCodeHash(code, [[10, 20]]), C.maskedCodeHash('0x' + 'ab'.repeat(99) + 'ac', [[10, 20]]));
  assert.equal(C.maskedCodeHash('0x', PINS.implementation.immutables), null);
  for (const k of ['implementation', 'factory', 'verifier', 'registry']) assert.match(PINS[k].maskedCodeHash, /^0x[0-9a-f]{64}$/);
});

test('an address that holds no clone is not a PQ account', async () => {
  const r = await C.inspectAccount({ pub: { getCode: async () => '0x6080' } }, ACCOUNT);
  assert.equal(r.ok, false); assert.match(r.why, /EIP-1167/);
});

test('an account address is computed without asking the factory', () => {
  const a = C.computeAddress('0x' + '3'.repeat(40), '0x' + '4'.repeat(40), { ownerKeyHash: '0x' + '5'.repeat(64), recoveryKeyHash: '0x' + '6'.repeat(64), recoveryDelay: 60, salt: '0x' + '7'.repeat(64) });
  assert.match(a, /^0x[0-9a-fA-F]{40}$/);
  assert.notEqual(a, C.computeAddress('0x' + '3'.repeat(40), '0x' + '4'.repeat(40), { ownerKeyHash: '0x' + '5'.repeat(64), recoveryKeyHash: '0x' + '6'.repeat(64), recoveryDelay: 61, salt: '0x' + '7'.repeat(64) }));
});
