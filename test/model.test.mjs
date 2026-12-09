import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/model.js';

const H = (c) => '0x' + c.repeat(32);
const A = (c) => '0x' + c.repeat(20);
const OWNER = H('a1'), RECOVERY = H('b2'), OPERATOR = H('c3'), OWNER2 = H('d4'), RECOVERY2 = H('e5');
const yes = () => true, no = () => false;
const fresh = () => M.create({ account: A('11'), ownerKeyHash: OWNER, recoveryKeyHash: RECOVERY, recoveryDelay: 60, registered: [OWNER, RECOVERY, OPERATOR, OWNER2, RECOVERY2] });
const GRANT = { grantId: H('01'), operatorKeyHash: OPERATOR, token: A('22'), recipients: [A('33')], maxPerPayment: 5n, totalAllowance: 12n, validAfter: 100, validUntil: 1000, deadline: 500 };
const pay = (amount, over = {}) => ({ grantId: H('01'), to: A('33'), amount, deadline: 500, ...over });

test('an account needs two different registered keys and a delay in range', () => {
  assert.ok(fresh());
  assert.equal(M.create({ account: A('11'), ownerKeyHash: OWNER, recoveryKeyHash: OWNER, recoveryDelay: 60, registered: [OWNER] }), null);
  assert.equal(M.create({ account: A('11'), ownerKeyHash: OWNER, recoveryKeyHash: RECOVERY, recoveryDelay: 59, registered: [OWNER, RECOVERY] }), null);
  assert.equal(M.create({ account: A('11'), ownerKeyHash: OWNER, recoveryKeyHash: RECOVERY, recoveryDelay: 60, registered: [OWNER] }), null);
});

test('a grant is accepted from the owner key only, once, with a registered operator key', () => {
  const s = fresh();
  assert.equal(M.apply(s, 200, 'grant', GRANT, OPERATOR, yes), 'WrongKey');
  assert.equal(M.apply(s, 200, 'grant', GRANT, OWNER, no), 'BadSignature');
  assert.equal(M.apply(s, 501, 'grant', GRANT, OWNER, yes), 'Expired');
  assert.equal(M.apply(s, 200, 'grant', { ...GRANT, operatorKeyHash: H('f6') }, OWNER, yes), 'KeyNotRegistered');
  assert.equal(M.apply(s, 200, 'grant', { ...GRANT, maxPerPayment: 13n }, OWNER, yes), 'BadGrant');
  assert.equal(M.apply(s, 200, 'grant', GRANT, OWNER, yes), null);
  assert.equal(s.ownerNonce, 1n);
  assert.equal(M.apply(s, 200, 'grant', GRANT, OWNER, yes), 'GrantExists');
});

test('a payment is accepted inside the grant and refused outside it', () => {
  const s = fresh(); M.apply(s, 200, 'grant', GRANT, OWNER, yes);
  assert.equal(M.apply(s, 99, 'pay', pay(1n), OPERATOR, yes), 'GrantNotLive');
  assert.equal(M.apply(s, 200, 'pay', pay(1n, { to: A('44') }), OPERATOR, yes), 'NotRecipient');
  assert.equal(M.apply(s, 200, 'pay', pay(6n), OPERATOR, yes), 'OverPaymentLimit');
  assert.equal(M.apply(s, 200, 'pay', pay(0n), OPERATOR, yes), 'OverPaymentLimit');
  assert.equal(M.apply(s, 200, 'pay', pay(1n), OWNER, yes), 'WrongKey');
  assert.equal(M.apply(s, 200, 'pay', pay(1n), OPERATOR, no), 'BadSignature');
  assert.equal(M.apply(s, 200, 'pay', pay(1n, { deadline: 150 }), OPERATOR, yes), 'Expired');
  assert.equal(M.apply(s, 200, 'pay', pay(5n), OPERATOR, yes), null);
  assert.equal(M.apply(s, 200, 'pay', pay(5n), OPERATOR, yes), null);
  assert.equal(M.apply(s, 200, 'pay', pay(3n), OPERATOR, yes), 'OverAllowance');
  assert.equal(M.apply(s, 200, 'pay', pay(2n), OPERATOR, yes), null);
  assert.equal(s.grants.get(H('01')).spent, 12n); assert.equal(s.grants.get(H('01')).nonce, 3n);
  assert.equal(s.paid.length, 3);
});

test('the model asks for the signature over the grant\'s own nonce and token', () => {
  const s = fresh(); M.apply(s, 200, 'grant', GRANT, OWNER, yes);
  const seen = [];
  M.apply(s, 200, 'pay', pay(1n), OPERATOR, (kind, nonce, values) => { seen.push([kind, nonce, values.token]); return true; });
  M.apply(s, 200, 'pay', pay(1n), OPERATOR, (kind, nonce, values) => { seen.push([kind, nonce, values.token]); return true; });
  assert.deepEqual(seen, [['pay', 0n, A('22')], ['pay', 1n, A('22')]]);
});

test('revocation ends a grant for good; rotation changes who the owner is', () => {
  const s = fresh(); M.apply(s, 200, 'grant', GRANT, OWNER, yes);
  assert.equal(M.apply(s, 200, 'revoke', { grantId: H('01'), deadline: 500 }, OWNER, yes), null);
  assert.equal(M.apply(s, 200, 'pay', pay(1n), OPERATOR, yes), 'GrantNotLive');
  assert.equal(M.apply(s, 200, 'revoke', { grantId: H('01'), deadline: 500 }, OWNER, yes), 'GrantNotLive');
  assert.equal(M.apply(s, 200, 'rotateOwner', { newOwnerKeyHash: OWNER2, deadline: 500 }, OWNER, yes), null);
  assert.equal(M.apply(s, 200, 'withdraw', { token: A('22'), to: A('33'), amount: 1n, deadline: 500 }, OWNER, yes), 'WrongKey');
  assert.equal(M.apply(s, 200, 'withdraw', { token: A('22'), to: A('33'), amount: 1n, deadline: 500 }, OWNER2, yes), null);
});

test('recovery waits for its delay, can be cancelled by the owner, and ends every grant', () => {
  const s = fresh(); M.apply(s, 200, 'grant', GRANT, OWNER, yes);
  const rec = { newOwnerKeyHash: OWNER2, newRecoveryKeyHash: RECOVERY2, deadline: 500 };
  assert.equal(M.apply(s, 200, 'initiateRecovery', rec, OWNER, yes), 'WrongKey');
  assert.equal(M.apply(s, 200, 'finalizeRecovery', {}, null, yes), 'NothingPending');
  assert.equal(M.apply(s, 200, 'initiateRecovery', rec, RECOVERY, yes), null);
  assert.equal(M.apply(s, 259, 'finalizeRecovery', {}, null, yes), 'TooEarly');
  assert.equal(M.apply(s, 210, 'cancelRecovery', { deadline: 500 }, OWNER, yes), null);
  assert.equal(M.apply(s, 300, 'finalizeRecovery', {}, null, yes), 'NothingPending');
  assert.equal(M.apply(s, 300, 'initiateRecovery', rec, RECOVERY, yes), null);
  assert.equal(M.apply(s, 360, 'finalizeRecovery', {}, null, yes), null);
  assert.equal(s.ownerKeyHash, OWNER2); assert.equal(s.recoveryKeyHash, RECOVERY2); assert.equal(s.epoch, 1);
  assert.equal(M.apply(s, 400, 'pay', pay(1n), OPERATOR, yes), 'GrantNotLive');
});
