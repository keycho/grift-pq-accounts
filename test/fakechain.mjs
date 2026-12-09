// A stand-in for a chain connection, for tests with no network: one account with one live grant.
import * as mldsa from '../src/mldsa.js';
import { SEED } from './helpers.mjs';

const Z32 = '0x' + '00'.repeat(32);
export const ACCOUNT = '0x1111111111111111111111111111111111111111';
export const TOKEN = '0x3333333333333333333333333333333333333333';
export const SHOP = '0x4444444444444444444444444444444444444444';
export const STRANGER = '0x0000000000000000000000000000000000000Bad';
export const GRANT_ID = '0x' + '22'.repeat(32);
export const operatorKey = () => { const publicKey = mldsa.publicKeyOf(SEED); return { role: 'operator', seed: SEED, publicKey: mldsa.hex(publicKey), keyHash: mldsa.keyHashOf(publicKey) }; };

export function fakeConn({ chainId = 31337, answersChainId = chainId } = {}) {
  const key = operatorKey();
  const state = { nonce: 0n, spent: 0n, revoked: false };
  const now = () => BigInt(Math.floor(Date.now() / 1000));
  const account = { VERIFIER: '0x' + 'a'.repeat(40), FACTORY: '0x' + 'b'.repeat(40), KEYS: '0x' + 'c'.repeat(40), epoch: 0, recoveryDelay: 60n, ownerKeyHash: '0x' + 'd1'.repeat(32), recoveryKeyHash: '0x' + 'e2'.repeat(32),
    ownerNonce: 0n, recoveryNonce: 0n, pendingOwnerKeyHash: Z32, pendingRecoveryKeyHash: Z32, recoveryReadyAt: 0n, scheduledRecoveryKeyHash: Z32, recoveryKeyChangeReadyAt: 0n };
  const pub = {
    getChainId: async () => answersChainId,
    getBlock: async () => ({ timestamp: now() }),
    readContract: async ({ functionName }) => {
      if (functionName in account) return account[functionName];
      if (functionName === 'getGrant') return [{ operatorKeyHash: key.keyHash, token: TOKEN, maxPerPayment: 5_000_000n, totalAllowance: 50_000_000n, spent: state.spent, nonce: state.nonce, epoch: 0, revoked: state.revoked, validAfter: Number(now()) - 60, validUntil: Number(now()) + 3600 }, [SHOP], !state.revoked];
      if (functionName === 'symbol') return 'PQT';
      if (functionName === 'decimals') return 6;
      if (functionName === 'balanceOf') return 100_000_000n;
      throw new Error(`fake chain: no ${functionName}`);
    },
  };
  return { conn: { rpc: 'http://127.0.0.1:0', chainId, local: true, pub }, state, key };
}
