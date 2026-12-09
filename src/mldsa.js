// PQ ACCOUNTS: ML-DSA-65 keys and signatures (docs/SPEC.md).
//
// No cryptography of ours. Key generation, signing and off-chain verification are @noble/post-quantum's ml_dsa65 (FIPS 204,
// the pure variant with a context string; never HashML-DSA). What this file adds is the ON-CHAIN FORM of a public key:
//
//   The Solidity verifier (ZKNOX_dilithium65, https://github.com/ZKNoxHQ/ETHDILITHIUM) does not expand a key on chain. It
//   reads, from calldata, a 38,112-byte EXPANDED KEY: the 30 polynomials of A_hat = ExpandA(rho) and the 6 of
//   NTT(t1 * 2^13), each as a length word (32) and 32 words of eight 32-bit coefficients, then a length word (64) and
//   tr = SHAKE256(pk, 64). expandKey() computes exactly that from the 1,952-byte FIPS 204 key, deterministically, and an
//   account stores keccak256 of it (keyHash). Anyone can recompute both from the public key.
//
// A key file holds a 32-byte seed (FIPS 204 xi) and nothing else; the key pair is derived from it every time.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { shake128, shake256, keccak_256 } from '@noble/hashes/sha3';

export const ALG = 'ML-DSA-65';
export const SEED_BYTES = 32;
export const PUBLIC_KEY_BYTES = 1952;
export const SIGNATURE_BYTES = 3309;
export const EXPANDED_KEY_BYTES = 38112;
const Q = 8380417;
const N = 256;
const K = 6;
const L = 5;
const D = 13;

export const hex = (b) => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export function fromHex(s) {
  const t = String(s).replace(/^0x/, '');
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(t)) throw new Error('not hex');
  return Uint8Array.from(t.match(/../g) || [], (x) => parseInt(x, 16));
}
export const utf8 = (s) => new TextEncoder().encode(s);

export function keypair(seed) {
  if (!(seed instanceof Uint8Array) || seed.length !== SEED_BYTES) throw new Error('an ML-DSA-65 seed is 32 bytes');
  return ml_dsa65.keygen(seed);
}
export const publicKeyOf = (seed) => keypair(seed).publicKey;

/// ML-DSA.Sign (FIPS 204 Algorithm 2), hedged: fresh randomness in every signature unless `deterministic` is asked for.
export function sign(seed, message, ctx, { deterministic = false } = {}) {
  if (ctx.length > 255) throw new Error('a context is at most 255 bytes');
  const { secretKey } = keypair(seed);
  return ml_dsa65.sign(message, secretKey, deterministic ? { context: ctx, extraEntropy: false } : { context: ctx });
}
export function verify(publicKey, message, ctx, signature) {
  if (publicKey.length !== PUBLIC_KEY_BYTES || signature.length !== SIGNATURE_BYTES || ctx.length > 255) return false;
  try { return ml_dsa65.verify(signature, message, publicKey, { context: ctx }); } catch { return false; }
}

// ---- the expanded key ---------------------------------------------------------------------------------------------------
const mulmod = (a, b) => Number((BigInt(a) * BigInt(b)) % BigInt(Q));
// zetas[k] = 1753^brv8(k) mod q (FIPS 204, section 7.5)
const ZETAS = (() => {
  const pows = new Array(N); pows[0] = 1;
  for (let i = 1; i < N; i++) pows[i] = mulmod(pows[i - 1], 1753);
  const z = new Array(N);
  for (let k = 0; k < N; k++) { let r = 0; for (let i = 0; i < 8; i++) r |= ((k >> i) & 1) << (7 - i); z[k] = pows[r]; }
  return z;
})();

// FIPS 204 Algorithm 41
function ntt(w) {
  const a = Array.from(w);
  let m = 0;
  for (let len = 128; len >= 1; len >>= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      const z = ZETAS[++m];
      for (let j = start; j < start + len; j++) {
        const t = mulmod(z, a[j + len]);
        a[j + len] = (a[j] - t + Q) % Q;
        a[j] = (a[j] + t) % Q;
      }
    }
  }
  return a;
}

// FIPS 204 Algorithm 30 (RejNTTPoly) on rho || s || r, for A_hat[r][s]
function rejNttPoly(rho, r, s) {
  const seed = new Uint8Array(34); seed.set(rho); seed[32] = s; seed[33] = r;
  const out = [];
  for (let len = 1024; out.length < N; len *= 2) {
    out.length = 0;
    const stream = shake128(seed, { dkLen: len });
    for (let i = 0; i + 3 <= stream.length && out.length < N; i += 3) {
      const c = stream[i] | (stream[i + 1] << 8) | ((stream[i + 2] & 0x7f) << 16);
      if (c < Q) out.push(c);
    }
  }
  return out;
}

// FIPS 204 SimpleBitUnpack with b = 2^10 - 1
function unpackT1(bytes) {
  const p = new Array(N);
  for (let i = 0; i < N; i++) {
    const bit = i * 10, o = bit >> 3, sh = bit & 7;
    p[i] = ((bytes[o] | (bytes[o + 1] << 8)) >> sh) & 0x3ff;
  }
  return p;
}

const word = (v) => v.toString(16).padStart(64, '0');
function encodePoly(coeffs) {
  let s = word(32n);
  for (let m = 0; m < 32; m++) { let w = 0n; for (let f = 0; f < 8; f++) w |= BigInt(coeffs[8 * m + f]) << BigInt(32 * f); s += word(w); }
  return s;
}

/// The 1,952-byte FIPS 204 public key as the 38,112 bytes the on-chain verifier reads.
export function expandKey(publicKey) {
  if (publicKey.length !== PUBLIC_KEY_BYTES) throw new Error('an ML-DSA-65 public key is 1,952 bytes');
  const rho = publicKey.subarray(0, 32);
  let s = '';
  for (let r = 0; r < K; r++) for (let c = 0; c < L; c++) s += encodePoly(rejNttPoly(rho, r, c));
  for (let i = 0; i < K; i++) {
    const t1 = unpackT1(publicKey.subarray(32 + 320 * i, 32 + 320 * (i + 1)));
    s += encodePoly(ntt(t1.map((x) => Number((BigInt(x) << BigInt(D)) % BigInt(Q)))));
  }
  s += word(64n) + hex(shake256(publicKey, { dkLen: 64 })).slice(2);
  const out = fromHex(s);
  if (out.length !== EXPANDED_KEY_BYTES) throw new Error('expanded key has the wrong length');
  return out;
}

/// What an account stores for a key: keccak256 of its expanded form.
export const keyHashOf = (publicKey) => hex(keccak_256(expandKey(publicKey)));
export const keccak = (bytes) => hex(keccak_256(bytes));
