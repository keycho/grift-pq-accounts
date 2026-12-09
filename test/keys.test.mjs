import test from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readFileSync, chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createKey, loadKey, publicPart, readPublic } from '../src/keystore.js';
import * as mldsa from '../src/mldsa.js';
import { tmp, run, SEED, posix } from './helpers.mjs';

test('a new key file is mode 0600, holds a 32-byte seed, and is never overwritten', () => {
  const f = join(tmp(), 'sub', 'owner.json');
  const k = createKey(f, 'owner');
  assert.equal(k.role, 'owner'); assert.equal(k.alg, 'ML-DSA-65'); assert.match(k.keyHash, /^0x[0-9a-f]{64}$/);
  if (posix) assert.equal(statSync(f).mode & 0o777, 0o600);
  const j = JSON.parse(readFileSync(f, 'utf8'));
  assert.match(j.seed, /^0x[0-9a-f]{64}$/);
  assert.throws(() => createKey(f, 'owner'), /never overwritten/);
  assert.equal(readFileSync(f, 'utf8'), JSON.stringify(j, null, 2) + '\n');
});

test('two generated keys differ; a role outside the three is refused', () => {
  const d = tmp();
  assert.notEqual(createKey(join(d, 'a.json'), 'operator').keyHash, createKey(join(d, 'b.json'), 'operator').keyHash);
  assert.throws(() => createKey(join(d, 'c.json'), 'admin'), /role is one of/);
});

test('loading checks the role, the permissions and that the seed derives the named key', () => {
  const d = tmp(); const f = join(d, 'op.json');
  const k = createKey(f, 'operator', { seed: SEED });
  assert.equal(loadKey(f, 'operator').keyHash, k.keyHash);
  assert.throws(() => loadKey(f, 'owner'), /is a operator key, not a owner key/);
  if (posix) { chmodSync(f, 0o644); assert.throws(() => loadKey(f, 'operator'), /readable by others/); chmodSync(f, 0o600); }
  const j = JSON.parse(readFileSync(f, 'utf8')); j.keyHash = '0x' + '00'.repeat(32);
  const g = join(d, 'forged.json'); writeFileSync(g, JSON.stringify(j), { mode: 0o600 });
  assert.throws(() => loadKey(g, 'operator'), /does not derive the key/);
});

test('the public part carries no seed, and a public key file that lies about its hash is refused', () => {
  const f = join(tmp(), 'op.json'); createKey(f, 'operator', { seed: SEED });
  const p = publicPart(f);
  assert.equal(p.seed, undefined); assert.equal(p.type, 'grift.world/pq-account-public-key/v1');
  assert.equal(p.publicKey.length, 2 + 2 * mldsa.PUBLIC_KEY_BYTES);
  assert.equal(readPublic(p).keyHash, p.keyHash);
  assert.throws(() => readPublic({ ...p, keyHash: '0x' + '11'.repeat(32) }), /names a key hash its key does not have/);
});

test('pq-account keygen prints the key hash and never the seed', () => {
  const f = join(tmp(), 'owner.json');
  const r = run('pq-account', ['keygen', '--role', 'owner', '--out', f]);
  assert.equal(r.status, 0, r.stderr);
  const seed = JSON.parse(readFileSync(f, 'utf8')).seed;
  assert.ok(!(r.stdout + r.stderr).includes(seed.slice(2)));
  assert.equal(JSON.parse(r.stdout).keyHash, publicPart(f).keyHash);
  assert.notEqual(run('pq-account', ['keygen', '--role', 'owner', '--out', f]).status, 0);
});

test('pq-account gas-wallet new writes a 0600 key file, prints only the address and the faucet, and never overwrites', () => {
  const f = join(tmp(), 'gas.key');
  const r = run('pq-account', ['gas-wallet', 'new', '--out', f]);
  assert.equal(r.status, 0, r.stderr);
  if (posix) assert.equal(statSync(f).mode & 0o777, 0o600);
  const key = readFileSync(f, 'utf8').trim();
  assert.match(key, /^0x[0-9a-f]{64}$/);
  assert.ok(!(r.stdout + r.stderr).includes(key.slice(2)), 'the private key is not printed');
  const out = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ['address', 'faucet']);
  assert.match(out.address, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(out.faucet, 'https://faucet.testnet.chain.robinhood.com');
  const again = run('pq-account', ['gas-wallet', 'new', '--out', f]);
  assert.notEqual(again.status, 0); assert.match(again.stderr, /never overwritten/);
  assert.equal(readFileSync(f, 'utf8').trim(), key);
});
