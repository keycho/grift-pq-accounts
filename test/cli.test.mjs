import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { keccak256, toHex } from 'viem';
import { createKey } from '../src/keystore.js';
import * as C from '../src/client.js';
import { tmp, run, ROOT, SEED } from './helpers.mjs';

const ACCOUNT = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x3333333333333333333333333333333333333333';
const SHOP = '0x4444444444444444444444444444444444444444';

test('--help works for each bin and names what it is', () => {
  for (const [bin, word] of [['pq-account', 'usage: pq-account <command>'], ['pq-account-signer', 'usage: pq-account-signer'], ['pq-account-mcp', 'pq-account-mcp'], ['pq-account-verify', 'usage: pq-account-verify']]) {
    const r = run(bin, ['--help']);
    assert.equal(r.status, 0, `${bin}: ${r.stderr}`); assert.ok(r.stdout.includes(word), bin);
  }
  assert.equal(run('pq-account', []).status, 0);
  const unknown = run('pq-account', ['frobnicate']);
  assert.equal(unknown.status, 1); assert.match(unknown.stderr, /no such command/);
});

test('the public CLI has no deploy command', () => {
  const r = run('pq-account', ['deploy']);
  assert.equal(r.status, 1); assert.match(r.stderr, /no such command: deploy/);
  assert.ok(!run('pq-account', ['--help']).stdout.includes('deploy'));
});

test('an owner signature needs a person: without a terminal and without --yes nothing is signed', () => {
  const d = tmp(); const owner = join(d, 'owner.json'), op = join(d, 'op.json');
  createKey(owner, 'owner', { seed: SEED }); createKey(op, 'operator');
  const args = ['grant', '--account', ACCOUNT, '--key', owner, '--operator', op, '--token', TOKEN, '--recipients', SHOP, '--max-per-payment', '5', '--total', '50', '--valid-for', '7d', '--grant-id', 'demo', '--chain', '31337', '--epoch', '0', '--nonce', '0'];
  const refused = run('pq-account', args, { input: '' });
  assert.equal(refused.status, 1); assert.match(refused.stderr, /needs a person to confirm/); assert.equal(refused.stdout, '');
  const signed = run('pq-account', [...args, '--yes']);
  assert.equal(signed.status, 0, signed.stderr);
  assert.match(signed.stderr, /YOU ARE ABOUT TO SIGN THIS MANDATE/); assert.match(signed.stderr, /can be used until .* and not after/);
  const auth = JSON.parse(signed.stdout);
  assert.deepEqual(C.checkAuthorization(auth), { ok: true });
  assert.equal(auth.kind, 'grant'); assert.equal(auth.chainId, 31337);
  // a named grant is keccak256 of the name, everywhere
  assert.equal(auth.values.grantId, keccak256(toHex('demo')));
  const left = auth.values.deadline - Math.floor(Date.now() / 1000);
  assert.ok(left > 540 && left <= 600, 'the default deadline is ten minutes');
  const short = JSON.parse(run('pq-account', [...args, '--yes', '--expires-in', '30s']).stdout);
  assert.ok(short.values.deadline - Math.floor(Date.now() / 1000) <= 30);
  assert.ok(!(signed.stdout + signed.stderr).includes(JSON.parse(readFileSync(owner, 'utf8')).seed.slice(2)));
});

test('a signing command refuses a key of the wrong role and a bare key hash', () => {
  const d = tmp(); const owner = join(d, 'owner.json'), op = join(d, 'op.json');
  createKey(owner, 'owner'); createKey(op, 'operator');
  const base = ['--account', ACCOUNT, '--token', TOKEN, '--recipients', SHOP, '--max-per-payment', '5', '--total', '50', '--valid-for', '7d', '--chain', '31337', '--epoch', '0', '--nonce', '0', '--yes'];
  const wrong = run('pq-account', ['grant', '--key', op, '--operator', op, ...base]);
  assert.equal(wrong.status, 1); assert.match(wrong.stderr, /is a operator key, not a owner key/);
  const bare = run('pq-account', ['grant', '--key', owner, '--operator', '0x' + '5'.repeat(64), ...base]);
  assert.equal(bare.status, 1); assert.match(bare.stderr, /bare key hash/);
});

test('mint-test-tokens works only for the built-in test token or a local chain', () => {
  const r = run('pq-account', ['mint-test-tokens', '--account', ACCOUNT, '--amount', '1', '--rpc', 'https://rpc.example.invalid', '--chain', '1', '--token', TOKEN]);
  assert.equal(r.status, 1); assert.match(r.stderr, /works only with the test token/);
  const other = run('pq-account', ['mint-test-tokens', '--account', ACCOUNT, '--amount', '1', '--network', 'robinhood-testnet', '--token', TOKEN]);
  assert.equal(other.status, 1); assert.match(other.stderr, /works only with the test token/);
});

test('a relayer key file that is not a key is refused without printing it', () => {
  const d = tmp(); const f = join(d, 'bad.key'); writeFileSync(f, 'this is not a key but it is a secret\n', { mode: 0o600 });
  const r = run('pq-account', ['finalize-recovery', '--account', ACCOUNT, '--rpc', 'http://127.0.0.1:9', '--chain', '31337', '--relayer-key-file', f]);
  assert.equal(r.status, 1); assert.match(r.stderr, /does not hold a 32-byte hex private key/); assert.ok(!r.stderr.includes('secret'));
});

test('the signer does not start without its key, account and grant', () => {
  const r = run('pq-account-signer', ['--account', ACCOUNT]);
  assert.equal(r.status, 1); assert.match(r.stderr, /missing --key/);
});

test('the package ships no private-key-shaped literal, local path or address of a person', () => {
  const skip = new Set(['node_modules', '.git', 'package-lock.json']);
  const files = []; const walk = (d) => { for (const n of readdirSync(d)) { if (skip.has(n)) continue; const p = join(d, n); statSync(p).isDirectory() ? walk(p) : files.push(p); } }; walk(ROOT);
  const text = files.filter((f) => /\.(m?js|json|md|sol|yml|yaml|txt)$|LICENSE$|\.gitignore$/.test(f));
  const anvil = ['ac0974bec39a17e36ba4a6b4d238ff94', '4bacb478cbed5efcae784d7bf4f2ff80'].join('');
  for (const f of text) {
    const s = readFileSync(f, 'utf8');
    assert.ok(!s.toLowerCase().includes(anvil), `${f}: a well-known development key`);
    assert.ok(!/\/(Users|home)\/[a-z][a-z0-9_-]+\//.test(s), `${f}: a local path`);
    assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.(com|org|net|io|world|ai|dev)\b/.test(s.replace(/noreply@[a-z.]+/g, '').replace(/git@github\.com/g, '')), `${f}: an email address`);
    assert.ok(!/"seed"\s*:\s*"0x[0-9a-f]{64}"/.test(s), `${f}: a key file`);
  }
});
