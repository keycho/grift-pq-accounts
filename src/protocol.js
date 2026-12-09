// PQ ACCOUNTS: the protocol, as the contract defines it (contracts/PQAccount.sol; docs/SPEC.md).
// What bytes each role signs, and the ABIs. Pure: no key, no network. A signer builds its message HERE, from the fields it
// was shown, and never signs bytes a node handed it; the chain is asked only for the epoch and the nonce, and a wrong
// answer to those can only produce a signature the account rejects.
import { encodeAbiParameters, keccak256, toBytes, parseAbi } from 'viem';
import { createRequire } from 'node:module';
import { utf8 } from './mldsa.js';

// plain JSON, read with require so that no import attribute is needed on any Node 20
const PINS = createRequire(import.meta.url)('./data/pins.json');

// v2 (2026-12): every signed message carries a deadline in its envelope, and the domain and contexts changed with it, so
// nothing signed for a v1 account verifies for a v2 account or the reverse.
export const VERSION = 'grift.world/pq-account/v2';
export const DOMAIN = keccak256(toBytes(VERSION));
export const CTX = Object.freeze({ owner: utf8(`${VERSION}/owner`), operator: utf8(`${VERSION}/operator`), recovery: utf8(`${VERSION}/recovery`) });
export const KIND = Object.freeze({ grant: 1, revoke: 2, revokeAll: 3, rekeyGrant: 4, rotateOwner: 5, withdraw: 6, cancelRecovery: 7, scheduleRecoveryKey: 8, pay: 16, initiateRecovery: 32 });
export const ROLE_OF_KIND = Object.freeze({ 1: 'owner', 2: 'owner', 3: 'owner', 4: 'owner', 5: 'owner', 6: 'owner', 7: 'owner', 8: 'owner', 16: 'operator', 32: 'recovery' });
export const MAX_RECIPIENTS = 16;
export const MIN_RECOVERY_DELAY = 60;
export const MAX_RECOVERY_DELAY = 90 * 86400;

const GRANT_TUPLE = { type: 'tuple', components: [
  { name: 'grantId', type: 'bytes32' }, { name: 'operatorKeyHash', type: 'bytes32' }, { name: 'token', type: 'address' }, { name: 'recipients', type: 'address[]' },
  { name: 'maxPerPayment', type: 'uint128' }, { name: 'totalAllowance', type: 'uint128' }, { name: 'validAfter', type: 'uint48' }, { name: 'validUntil', type: 'uint48' }] };
const enc = (types, values) => encodeAbiParameters(types.map((type) => (typeof type === 'string' ? { type } : type)), values);

// the `fields` of each kind of message, exactly as the contract encodes them
export const FIELDS = Object.freeze({
  grant: (p) => enc([GRANT_TUPLE], [normalizeGrant(p)]),
  revoke: ({ grantId }) => enc(['bytes32'], [grantId]),
  revokeAll: () => '0x',
  rekeyGrant: ({ grantId, newOperatorKeyHash }) => enc(['bytes32', 'bytes32'], [grantId, newOperatorKeyHash]),
  rotateOwner: ({ newOwnerKeyHash }) => enc(['bytes32'], [newOwnerKeyHash]),
  withdraw: ({ token, to, amount }) => enc(['address', 'address', 'uint256'], [token, to, BigInt(amount)]),
  cancelRecovery: () => '0x',
  scheduleRecoveryKey: ({ newRecoveryKeyHash }) => enc(['bytes32'], [newRecoveryKeyHash]),
  pay: ({ grantId, token, to, amount }) => enc(['bytes32', 'address', 'address', 'uint128'], [grantId, token, to, BigInt(amount)]),
  initiateRecovery: ({ newOwnerKeyHash, newRecoveryKeyHash }) => enc(['bytes32', 'bytes32'], [newOwnerKeyHash, newRecoveryKeyHash]),
});

export function normalizeGrant(p) {
  return { grantId: p.grantId, operatorKeyHash: p.operatorKeyHash, token: p.token, recipients: [...p.recipients], maxPerPayment: BigInt(p.maxPerPayment), totalAllowance: BigInt(p.totalAllowance), validAfter: Number(p.validAfter), validUntil: Number(p.validUntil) };
}

/// The bytes a key signs: abi.encode(DOMAIN, chainId, account, epoch, kind, nonce, deadline, fields). `where` = { chainId,
/// account, epoch }; `values.deadline` is the last second (unix time) at which the account accepts the message.
export function message(where, kindName, nonce, values) {
  const kind = KIND[kindName];
  if (!kind) throw new Error(`no such kind of message: ${kindName}`);
  const deadline = Number(values?.deadline);
  if (!Number.isSafeInteger(deadline) || deadline <= 0 || deadline >= 2 ** 48) throw new Error('every signed message needs a deadline (unix seconds)');
  return toBytes(enc(['bytes32', 'uint256', 'address', 'uint32', 'uint8', 'uint64', 'uint48', 'bytes'], [DOMAIN, BigInt(where.chainId), where.account, Number(where.epoch), kind, BigInt(nonce), deadline, FIELDS[kindName](values)]));
}
export const contextFor = (kindName) => CTX[ROLE_OF_KIND[KIND[kindName]]];

/// What the contract itself would refuse in a grant, said before anyone signs it.
export function grantProblems(p, { account, ownerKeyHash, recoveryKeyHash } = {}) {
  const out = [];
  const z = /^0x0{40}$/i;
  if (!/^0x[0-9a-f]{64}$/i.test(p.grantId || '') || /^0x0{64}$/.test(p.grantId)) out.push('grantId must be 32 non-zero bytes');
  if (!/^0x[0-9a-f]{64}$/i.test(p.operatorKeyHash || '') || /^0x0{64}$/.test(p.operatorKeyHash)) out.push('operatorKeyHash must be 32 non-zero bytes');
  if (ownerKeyHash && p.operatorKeyHash === ownerKeyHash) out.push('the operator key is the owner key');
  if (recoveryKeyHash && p.operatorKeyHash === recoveryKeyHash) out.push('the operator key is the recovery key');
  if (!/^0x[0-9a-f]{40}$/i.test(p.token || '') || z.test(p.token)) out.push('token must be an address');
  if (account && p.token?.toLowerCase() === account.toLowerCase()) out.push('the token is the account itself');
  const r = p.recipients || [];
  if (r.length === 0 || r.length > MAX_RECIPIENTS) out.push(`between 1 and ${MAX_RECIPIENTS} recipients`);
  if (new Set(r.map((x) => x.toLowerCase())).size !== r.length) out.push('a recipient is listed twice');
  if (r.some((x) => !/^0x[0-9a-f]{40}$/i.test(x) || z.test(x))) out.push('a recipient is not an address');
  if (account && r.some((x) => x.toLowerCase() === account.toLowerCase())) out.push('the account is its own recipient');
  let max, total;
  try { max = BigInt(p.maxPerPayment); total = BigInt(p.totalAllowance); } catch { out.push('limits must be integers of token units'); }
  if (max !== undefined && total !== undefined) {
    if (max <= 0n) out.push('maxPerPayment must be above zero');
    if (max > total) out.push('maxPerPayment is above totalAllowance');
    if (total >= 1n << 128n) out.push('totalAllowance does not fit 128 bits');
  }
  if (!(Number.isSafeInteger(Number(p.validAfter)) && Number.isSafeInteger(Number(p.validUntil))) || Number(p.validUntil) < Number(p.validAfter)) out.push('validUntil is before validAfter');
  return out;
}

export const ACCOUNT_ABI = parseAbi([
  'struct Grant { bytes32 operatorKeyHash; address token; uint48 validAfter; uint48 validUntil; uint128 maxPerPayment; uint128 totalAllowance; uint128 spent; uint64 nonce; uint32 epoch; bool revoked; }',
  'struct GrantParams { bytes32 grantId; bytes32 operatorKeyHash; address token; address[] recipients; uint128 maxPerPayment; uint128 totalAllowance; uint48 validAfter; uint48 validUntil; }',
  'function DOMAIN() view returns (bytes32)',
  'function VERIFIER() view returns (address)',
  'function FACTORY() view returns (address)',
  'function KEYS() view returns (address)',
  'function epoch() view returns (uint32)',
  'function recoveryDelay() view returns (uint64)',
  'function ownerKeyHash() view returns (bytes32)',
  'function recoveryKeyHash() view returns (bytes32)',
  'function ownerNonce() view returns (uint64)',
  'function recoveryNonce() view returns (uint64)',
  'function pendingOwnerKeyHash() view returns (bytes32)',
  'function pendingRecoveryKeyHash() view returns (bytes32)',
  'function recoveryReadyAt() view returns (uint64)',
  'function scheduledRecoveryKeyHash() view returns (bytes32)',
  'function recoveryKeyChangeReadyAt() view returns (uint64)',
  'function isRecipient(bytes32 grantId, address who) view returns (bool)',
  'function getGrant(bytes32 grantId) view returns (Grant g, address[] recipients, bool live)',
  'function payMessage(bytes32 grantId, address to, uint128 amount, uint48 deadline) view returns (bytes)',
  'function ownerMessage(uint8 kind, uint48 deadline, bytes fields) view returns (bytes)',
  'function recoveryMessage(uint8 kind, uint48 deadline, bytes fields) view returns (bytes)',
  'function pay(bytes32 grantId, address to, uint128 amount, uint48 deadline, bytes operatorKey, bytes signature)',
  'function grant(GrantParams p, uint48 deadline, bytes ownerKey, bytes signature)',
  'function revoke(bytes32 grantId, uint48 deadline, bytes ownerKey, bytes signature)',
  'function revokeAll(uint48 deadline, bytes ownerKey, bytes signature)',
  'function rekeyGrant(bytes32 grantId, bytes32 newOperatorKeyHash, uint48 deadline, bytes ownerKey, bytes signature)',
  'function rotateOwner(bytes32 newOwnerKeyHash, uint48 deadline, bytes ownerKey, bytes signature)',
  'function withdraw(address token, address to, uint256 amount, uint48 deadline, bytes ownerKey, bytes signature)',
  'function cancelRecovery(uint48 deadline, bytes ownerKey, bytes signature)',
  'function scheduleRecoveryKey(bytes32 newRecoveryKeyHash, uint48 deadline, bytes ownerKey, bytes signature)',
  'function finalizeRecoveryKey()',
  'function initiateRecovery(bytes32 newOwnerKeyHash, bytes32 newRecoveryKeyHash, uint48 deadline, bytes recoveryKey, bytes signature)',
  'function finalizeRecovery()',
  'event Created(bytes32 ownerKeyHash, bytes32 recoveryKeyHash, uint64 recoveryDelay, address verifier)',
  'event Granted(bytes32 indexed grantId, GrantParams params, uint32 epoch)',
  'event Revoked(bytes32 indexed grantId)',
  'event RevokedAll(uint32 newEpoch)',
  'event GrantRekeyed(bytes32 indexed grantId, bytes32 oldOperatorKeyHash, bytes32 newOperatorKeyHash)',
  'event OwnerRotated(bytes32 oldOwnerKeyHash, bytes32 newOwnerKeyHash)',
  'event Paid(bytes32 indexed grantId, address indexed token, address indexed to, uint256 amount, uint64 nonce, uint128 spent)',
  'event Withdrawn(address indexed token, address indexed to, uint256 amount)',
  'event RecoveryInitiated(bytes32 newOwnerKeyHash, bytes32 newRecoveryKeyHash, uint64 readyAt)',
  'event RecoveryCancelled()',
  'event Recovered(bytes32 newOwnerKeyHash, bytes32 newRecoveryKeyHash, uint32 newEpoch)',
  'event RecoveryKeyChangeScheduled(bytes32 newRecoveryKeyHash, uint64 readyAt)',
  'event RecoveryKeyChanged(bytes32 newRecoveryKeyHash)',
  'error NotFactory()', 'error AlreadyInitialized()', 'error BadConfig()', 'error Reentered()', 'error WrongKey()', 'error BadSignature()', 'error Expired()',
  'error GrantExists()', 'error BadGrant()', 'error GrantNotLive()', 'error NotRecipient()', 'error OverPaymentLimit()', 'error OverAllowance()', 'error TransferFailed()',
  'error RecoveryPending()', 'error NothingPending()', 'error TooEarly()',
  'error RecoveryKeyChangeDue()', 'error KeyNotRegistered()',
]);

export const FACTORY_ABI = parseAbi([
  'function IMPLEMENTATION() view returns (address)',
  'function VERIFIER() view returns (address)',
  'function KEYS() view returns (address)',
  'function create(bytes32 ownerKeyHash, bytes32 recoveryKeyHash, uint64 recoveryDelay, bytes32 salt) returns (address account)',
  'function addressOf(bytes32 ownerKeyHash, bytes32 recoveryKeyHash, uint64 recoveryDelay, bytes32 salt) view returns (address)',
  'event AccountCreated(address indexed account, bytes32 ownerKeyHash, bytes32 recoveryKeyHash, uint64 recoveryDelay, bytes32 salt)',
  'error CreateFailed()',
  // the account's own refusals, which a creation passes through
  'error BadConfig()', 'error KeyNotRegistered()',
]);

// the key registry: derives a key's on-chain form from its FIPS 204 public key, on chain, and records the hash
export const REGISTRY_ABI = parseAbi([
  'function F1600() view returns (address)',
  'function isRegistered(bytes32 keyHash) view returns (bool)',
  'function register(bytes publicKey) returns (bytes32 keyHash)',
  'function keyHashOf(bytes publicKey) view returns (bytes32)',
  'function expand(bytes publicKey) view returns (bytes)',
  'event KeyRegistered(bytes32 indexed keyHash, bytes publicKey)',
  'error BadHelper()', 'error BadKeyLength()', 'error DegenerateKey()', 'error HelperCallFailed_()',
]);

export const VERIFIER_ABI = parseAbi([
  'function verify(bytes key, bytes message, bytes signature, bytes ctx) view returns (bool)',
  'function f1600Helper() view returns (address)',
]);

export const ERC20_ABI = parseAbi([
  'function name() view returns (string)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)', 'function allowance(address, address) view returns (uint256)',
  'function mint(address to, uint256 amount)', 'function transfer(address to, uint256 amount) returns (bool)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

// the vendored verifier's Keccak-f[1600] helper, pinned by its runtime's code hash (ZKNOX_dilithium65.F1600_CODEHASH)
export const F1600_CODEHASH = PINS.f1600CodeHash;
export { PINS };
export const cloneCodeOf = (implementation) => `0x363d3d373d3d3d363d73${implementation.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;
