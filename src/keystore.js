// PQ ACCOUNTS: key files. One file per key, holding the 32-byte ML-DSA-65 seed and what derives from it. Written once,
// mode 0600 in a 0700 directory, never overwritten, never printed. Which machine and which OS user holds which file is
// the whole of the isolation between roles (docs/THREAT-MODEL.md): the owner and recovery files do not belong
// anywhere an agent can read.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { publicKeyOf, keyHashOf, hex, fromHex, ALG } from './mldsa.js';

export const ROLES = ['owner', 'operator', 'recovery'];

export function describe(seed) {
  const publicKey = publicKeyOf(seed);
  return { alg: ALG, publicKey: hex(publicKey), keyHash: keyHashOf(publicKey) };
}

/// Make a new key file. Refuses to replace one. `seed` only for tests and documented examples with disposable keys.
export function createKey(path, role, { seed } = {}) {
  if (!ROLES.includes(role)) throw new Error(`role is one of ${ROLES.join(', ')}`);
  if (existsSync(path)) throw new Error(`${path} exists; a key file is never overwritten`);
  const s = seed ?? new Uint8Array(randomBytes(32));
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const d = describe(s);
  writeFileSync(path, JSON.stringify({ type: 'grift.world/pq-account-key/v1', role, ...d, seed: hex(s), created: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  chmodSync(path, 0o600);
  return { role, ...d };
}

/// Load a key file. The seed stays in the returned closure's object; callers pass it to sign and nowhere else.
export function loadKey(path, role) {
  const st = statSync(path);
  if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) throw new Error(`${path} is readable by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it`);
  const j = JSON.parse(readFileSync(path, 'utf8'));
  if (j.type !== 'grift.world/pq-account-key/v1') throw new Error(`${path} is not a PQ account key file`);
  if (role && j.role !== role) throw new Error(`${path} is a ${j.role} key, not a ${role} key`);
  const seed = fromHex(j.seed);
  const d = describe(seed);
  if (d.keyHash !== j.keyHash || d.publicKey !== j.publicKey) throw new Error(`${path}: the seed does not derive the key the file names`);
  return { role: j.role, seed, ...d };
}

/// The public half of a key file, for handing to someone else (an owner needs an operator's public key, not its file).
export function publicPart(path) {
  const j = JSON.parse(readFileSync(path, 'utf8'));
  if (j.seed) { const d = describe(fromHex(j.seed)); return { type: 'grift.world/pq-account-public-key/v1', role: j.role, ...d }; }
  return readPublic(j);
}
export function readPublic(j) {
  if (j.type !== 'grift.world/pq-account-public-key/v1') throw new Error('not a PQ account public key file');
  const keyHash = keyHashOf(fromHex(j.publicKey));
  if (j.keyHash && j.keyHash !== keyHash) throw new Error('the public key file names a key hash its key does not have');
  return { type: j.type, role: j.role, alg: ALG, publicKey: j.publicKey, keyHash };
}
