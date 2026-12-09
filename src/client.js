// PQ ACCOUNTS: the client (README.md, SDK). Three separate things, so that no one of them needs what another holds:
//   READ       state from a chain (any RPC; nothing secret)
//   AUTHORIZE  a signature by one key over one message built locally from fields (no network at all once epoch and nonce
//              are known)
//   RELAY      submit an authorization from any funded classical wallet; the relayer has no authority, pays the
//              gas, and can do nothing with an authorization except submit it or not
import * as viem from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ACCOUNT_ABI, FACTORY_ABI, REGISTRY_ABI, ERC20_ABI, VERIFIER_ABI, message, contextFor, normalizeGrant, grantProblems, cloneCodeOf, F1600_CODEHASH, PINS } from './protocol.js';
import { sign, expandKey, publicKeyOf, keyHashOf, hex, fromHex, verify as verifyOffchain } from './mldsa.js';

export function connect({ rpc, chainId }) {
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(rpc);
  const chain = viem.defineChain({ id: Number(chainId), name: `chain ${chainId}`, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
  const transport = viem.http(rpc, local ? {} : { timeout: 30_000, retryCount: 6, retryDelay: 1500 });
  const pub = viem.createPublicClient({ chain, transport, pollingInterval: local ? 100 : 1500 });
  return { rpc, chain, chainId: Number(chainId), pub, transport, local };
}
export function relayer(conn, privateKey) {
  const account = privateKeyToAccount(privateKey);
  return { address: account.address, wallet: viem.createWalletClient({ account, chain: conn.chain, transport: conn.transport }) };
}

// ---- READ ---------------------------------------------------------------------------------------------------------------
const NAMES = ['VERIFIER', 'FACTORY', 'KEYS', 'epoch', 'recoveryDelay', 'ownerKeyHash', 'recoveryKeyHash', 'ownerNonce', 'recoveryNonce', 'pendingOwnerKeyHash', 'pendingRecoveryKeyHash', 'recoveryReadyAt', 'scheduledRecoveryKeyHash', 'recoveryKeyChangeReadyAt'];
export async function readAccount(conn, account, { blockNumber } = {}) {
  // the chain id comes from the caller's configuration, never from the RPC: a signer must not be told which chain it signs for
  const chainId = await conn.pub.getChainId();
  if (conn.chainId && chainId !== conn.chainId) throw new Error(`the RPC answers for chain ${chainId}, not the configured chain ${conn.chainId}`);
  const vals = await Promise.all(NAMES.map((functionName) => conn.pub.readContract({ address: account, abi: ACCOUNT_ABI, functionName, blockNumber })));
  const s = Object.fromEntries(NAMES.map((n, i) => [n, vals[i]]));
  return { chainId, account: viem.getAddress(account), verifier: s.VERIFIER, factory: s.FACTORY, registry: s.KEYS, epoch: Number(s.epoch), recoveryDelay: Number(s.recoveryDelay), ownerKeyHash: s.ownerKeyHash, recoveryKeyHash: s.recoveryKeyHash,
    ownerNonce: s.ownerNonce, recoveryNonce: s.recoveryNonce,
    pendingRecovery: s.recoveryReadyAt === 0n ? null : { newOwnerKeyHash: s.pendingOwnerKeyHash, newRecoveryKeyHash: s.pendingRecoveryKeyHash, readyAt: Number(s.recoveryReadyAt) },
    pendingRecoveryKey: s.recoveryKeyChangeReadyAt === 0n ? null : { newRecoveryKeyHash: s.scheduledRecoveryKeyHash, readyAt: Number(s.recoveryKeyChangeReadyAt) } };
}
export async function readGrant(conn, account, grantId, { blockNumber } = {}) {
  const [g, recipients, live] = await conn.pub.readContract({ address: account, abi: ACCOUNT_ABI, functionName: 'getGrant', args: [grantId], blockNumber });
  if (/^0x0{64}$/.test(g.operatorKeyHash)) return null;
  return { grantId, operatorKeyHash: g.operatorKeyHash, token: g.token, recipients: [...recipients], maxPerPayment: g.maxPerPayment, totalAllowance: g.totalAllowance, spent: g.spent, remaining: g.totalAllowance - g.spent,
    nonce: g.nonce, epoch: Number(g.epoch), revoked: g.revoked, validAfter: Number(g.validAfter), validUntil: Number(g.validUntil), live };
}
export async function readToken(conn, token, holder) {
  const [symbol, decimals, balance] = await Promise.all([
    conn.pub.readContract({ address: token, abi: ERC20_ABI, functionName: 'symbol' }).catch(() => '?'),
    conn.pub.readContract({ address: token, abi: ERC20_ABI, functionName: 'decimals' }).catch(() => 0),
    conn.pub.readContract({ address: token, abi: ERC20_ABI, functionName: 'balanceOf', args: [holder] })]);
  return { token, symbol, decimals: Number(decimals), balance };
}
/// Every grant the account ever made, from its Granted events.
export async function listGrantIds(conn, account, { fromBlock = 0n } = {}) {
  const logs = await conn.pub.getLogs({ address: account, event: viem.getAbiItem({ abi: ACCOUNT_ABI, name: 'Granted' }), fromBlock, toBlock: 'latest' });
  return logs.map((l) => l.args.grantId);
}

/// keccak256 of a contract's runtime with its immutable slots zeroed: what pins.json records.
export function maskedCodeHash(code, immutables) {
  let h = (code || '0x').slice(2);
  for (const [s, l] of immutables) { if (h.length < (s + l) * 2) return null; h = h.slice(0, s * 2) + '0'.repeat(l * 2) + h.slice((s + l) * 2); }
  return viem.keccak256('0x' + h);
}
/// Is this address a PQAccount: a clone of the pinned implementation, made by the pinned factory code, over the pinned verifier,
/// key registry and helper code? Compares code with src/data/pins.json; what the contracts say about themselves is not enough.
export async function inspectAccount(conn, account) {
  const code = await conn.pub.getCode({ address: account });
  const m = /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/i.exec(code || '');
  if (!m) return { ok: false, why: 'the address does not hold an EIP-1167 clone' };
  const implementation = viem.getAddress('0x' + m[1]);
  const [factory, verifier, registry] = await Promise.all(['FACTORY', 'VERIFIER', 'KEYS'].map((functionName) => conn.pub.readContract({ address: account, abi: ACCOUNT_ABI, functionName }).catch(() => null)));
  if (!factory || !verifier || !registry) return { ok: false, why: 'the clone does not answer as a v2 PQAccount (no FACTORY, VERIFIER or KEYS): an earlier version, or something else', implementation };
  const [fImpl, fVer, fKeys] = await Promise.all(['IMPLEMENTATION', 'VERIFIER', 'KEYS'].map((functionName) => conn.pub.readContract({ address: factory, abi: FACTORY_ABI, functionName }).catch(() => null)));
  const rHelper = await conn.pub.readContract({ address: registry, abi: REGISTRY_ABI, functionName: 'F1600' }).catch(() => null);
  const helper = await conn.pub.readContract({ address: verifier, abi: VERIFIER_ABI, functionName: 'f1600Helper' }).catch(() => null);
  const codeHash = async (a) => (a ? viem.keccak256((await conn.pub.getCode({ address: a })) || '0x') : null);
  const out = { implementation, factory, verifier, registry, helper, codeHashes: { implementation: await codeHash(implementation), factory: await codeHash(factory), verifier: await codeHash(verifier), registry: await codeHash(registry), helper: await codeHash(helper) } };
  if (fImpl !== implementation || fVer !== verifier || fKeys !== registry) return { ok: false, why: 'the factory the account names does not name this implementation, verifier and key registry', ...out };
  if (!helper || rHelper !== helper) return { ok: false, why: 'the key registry and the verifier do not use the same Keccak helper', ...out };
  if (out.codeHashes.helper !== F1600_CODEHASH) return { ok: false, why: 'the verifier\'s Keccak helper is not the pinned bytecode', ...out };
  for (const [what, address] of [['implementation', implementation], ['factory', factory], ['verifier', verifier], ['registry', registry]]) {
    const got = maskedCodeHash(await conn.pub.getCode({ address }), PINS[what].immutables);
    if (got !== PINS[what].maskedCodeHash) return { ok: false, why: `the ${what} at ${address} is not the pinned code (a look-alike, or a build this tool does not know)`, ...out };
  }
  return { ok: true, ...out, cloneCode: cloneCodeOf(implementation) };
}

// ---- AUTHORIZE ----------------------------------------------------------------------------------------------------------
const FUNCTION = { grant: 'grant', revoke: 'revoke', revokeAll: 'revokeAll', rekeyGrant: 'rekeyGrant', rotateOwner: 'rotateOwner', withdraw: 'withdraw', cancelRecovery: 'cancelRecovery',
  scheduleRecoveryKey: 'scheduleRecoveryKey', pay: 'pay', initiateRecovery: 'initiateRecovery' };
const ARGS = {
  grant: (v) => [normalizeGrant(v), Number(v.deadline)],
  revoke: (v) => [v.grantId, Number(v.deadline)],
  revokeAll: (v) => [Number(v.deadline)],
  rekeyGrant: (v) => [v.grantId, v.newOperatorKeyHash, Number(v.deadline)],
  rotateOwner: (v) => [v.newOwnerKeyHash, Number(v.deadline)],
  withdraw: (v) => [v.token, v.to, BigInt(v.amount), Number(v.deadline)],
  cancelRecovery: (v) => [Number(v.deadline)],
  scheduleRecoveryKey: (v) => [v.newRecoveryKeyHash, Number(v.deadline)],
  pay: (v) => [v.grantId, v.to, BigInt(v.amount), Number(v.deadline)],
  initiateRecovery: (v) => [v.newOwnerKeyHash, v.newRecoveryKeyHash, Number(v.deadline)],
};

/// Sign one message. `where` = { chainId, account, epoch }; `nonce` the role's (or the grant's) next nonce; `values.deadline`
/// the last second the account will accept it (every kind has one).
/// Returns an AUTHORIZATION: plain data, safe to hand to any relayer, good for exactly this call.
export function authorize(seed, where, kind, nonce, values) {
  if (!FUNCTION[kind]) throw new Error(`no such kind: ${kind}`);
  if (kind === 'grant') { const bad = grantProblems(values, { account: where.account }); if (bad.length) throw new Error(`this grant would be refused: ${bad.join('; ')}`); }
  const msg = message(where, kind, nonce, values);
  const publicKey = publicKeyOf(seed);
  const signature = sign(seed, msg, contextFor(kind));
  if (!verifyOffchain(publicKey, msg, contextFor(kind), signature)) throw new Error('the signature just made does not verify');
  return { type: 'grift.world/pq-account-authorization/v2', chainId: Number(where.chainId), account: where.account, epoch: Number(where.epoch), kind, nonce: String(nonce), values: jsonable(values),
    keyHash: keyHashOf(publicKey), publicKey: hex(publicKey), message: hex(msg), signature: hex(signature) };
}
const jsonable = (v) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x)));

/// The contract call that carries an authorization.
export function callOf(auth) {
  return { address: auth.account, abi: ACCOUNT_ABI, functionName: FUNCTION[auth.kind], args: [...ARGS[auth.kind](auth.values), hex(expandKey(fromHex(auth.publicKey))), auth.signature] };
}
/// Check an authorization off chain: the message is what its fields say, and the signature is the key's.
export function checkAuthorization(auth) {
  const msg = message({ chainId: auth.chainId, account: auth.account, epoch: auth.epoch }, auth.kind, auth.nonce, auth.values);
  if (hex(msg) !== auth.message) return { ok: false, why: 'the message is not the encoding of the fields' };
  const pk = fromHex(auth.publicKey);
  if (keyHashOf(pk) !== auth.keyHash) return { ok: false, why: 'the key hash is not the key\'s' };
  if (!verifyOffchain(pk, msg, contextFor(auth.kind), fromHex(auth.signature))) return { ok: false, why: 'the signature does not verify' };
  return { ok: true };
}

/// Read what a signer needs, then authorize. The chain's answers are not trusted for anything but freshness.
/// `review(where, nonce, values)`, if given, is awaited before signing, and what it is shown is exactly what is signed.
/// A message with no deadline of its own gets this clock's time plus `validFor` seconds (default ten minutes): an
/// authorization that is never relayed stops being usable then, whatever happens to it.
export const DEFAULT_VALID_FOR = 600;
export async function authorizeNow(conn, seed, account, kind, values, { review, validFor = DEFAULT_VALID_FOR } = {}) {
  if (values.deadline === undefined) values = { ...values, deadline: Math.floor(Date.now() / 1000) + Number(validFor) };
  const s = await readAccount(conn, account);
  const where = { chainId: s.chainId, account: s.account, epoch: s.epoch };
  let nonce = kind === 'initiateRecovery' ? s.recoveryNonce : s.ownerNonce;
  if (kind === 'pay') {
    const g = await readGrant(conn, account, values.grantId);
    if (!g) throw new Error('no such grant');
    nonce = g.nonce; values = { ...values, token: values.token ?? g.token };
  }
  if (review) await review(where, nonce, values);
  return authorize(seed, where, kind, nonce, values);
}

// ---- RELAY --------------------------------------------------------------------------------------------------------------
export function revertName(e) {
  for (let x = e; x; x = x.cause) {
    if (x.data?.errorName) return x.data.errorName;
    if (x.name === 'ContractFunctionRevertedError' && x.reason) return x.reason;
  }
  return null;
}
/// Would the chain accept this call now? { ok: true, gas } or { ok: false, error }. Sends nothing.
export async function simulate(conn, call, from = '0x000000000000000000000000000000000000dEaD') {
  try {
    await conn.pub.simulateContract({ ...call, account: from });
    return { ok: true };
  } catch (e) { return { ok: false, error: revertName(e) || e.shortMessage || e.message }; }
}
/// Submit a call from the relayer's wallet and wait for its receipt. Throws on a revert, with the contract's error name.
export async function send(conn, rel, call, { gas } = {}) {
  let request;
  try { ({ request } = await conn.pub.simulateContract({ ...call, account: rel.wallet.account })); } catch (e) { const n = revertName(e); throw Object.assign(new Error(n ? `the account refuses: ${n}` : e.shortMessage || e.message), { revert: n }); }
  const hash = await rel.wallet.writeContract(gas ? { ...request, gas } : request);
  const receipt = await conn.pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`transaction ${hash} reverted`);
  return receipt;
}
export const relay = (conn, rel, auth, opts) => send(conn, rel, callOf(auth), opts);
export const finalize = (conn, rel, account, which) => send(conn, rel, { address: account, abi: ACCOUNT_ABI, functionName: which === 'recoveryKey' ? 'finalizeRecoveryKey' : 'finalizeRecovery', args: [] });

// ---- CREATE -------------------------------------------------------------------------------------------------------------
export async function predictAddress(conn, factory, { ownerKeyHash, recoveryKeyHash, recoveryDelay, salt }) {
  return conn.pub.readContract({ address: factory, abi: FACTORY_ABI, functionName: 'addressOf', args: [ownerKeyHash, recoveryKeyHash, BigInt(recoveryDelay), salt] });
}
/// The same address, computed here from the factory, its implementation and the parameters (CREATE2), without asking the factory.
export function computeAddress(factory, implementation, { ownerKeyHash, recoveryKeyHash, recoveryDelay, salt }) {
  const s = viem.keccak256(viem.encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'bytes32' }], [ownerKeyHash, recoveryKeyHash, BigInt(recoveryDelay), salt]));
  return viem.getContractAddress({ opcode: 'CREATE2', from: factory, salt: s, bytecode: `0x3d602d80600a3d3981f3${cloneCodeOf(implementation).slice(2)}` });
}
export async function createAccount(conn, rel, factory, cfg) {
  const account = await predictAddress(conn, factory, cfg);
  const implementation = await conn.pub.readContract({ address: factory, abi: FACTORY_ABI, functionName: 'IMPLEMENTATION' });
  if (viem.getAddress(account) !== computeAddress(factory, implementation, cfg)) throw new Error('the factory\'s answer is not the address these parameters determine');
  const receipt = await send(conn, rel, { address: factory, abi: FACTORY_ABI, functionName: 'create', args: [cfg.ownerKeyHash, cfg.recoveryKeyHash, BigInt(cfg.recoveryDelay), cfg.salt] });
  return { account, receipt };
}
// ---- KEYS ---------------------------------------------------------------------------------------------------------------
export const registryOf = (conn, factoryOrAccount) => conn.pub.readContract({ address: factoryOrAccount, abi: FACTORY_ABI, functionName: 'KEYS' });
export const isRegistered = (conn, registry, keyHash) => conn.pub.readContract({ address: registry, abi: REGISTRY_ABI, functionName: 'isRegistered', args: [keyHash] });
/// Put a public key in the registry (anyone may; the relayer pays). The registry derives the key's on-chain form itself, and
/// the hash it records must be the one computed here: if the two differ, something is wrong and nothing is sent.
export async function registerKey(conn, rel, registry, publicKeyHex) {
  const keyHash = keyHashOf(fromHex(publicKeyHex));
  if (await isRegistered(conn, registry, keyHash)) return { keyHash, already: true };
  const onchain = await conn.pub.readContract({ address: registry, abi: REGISTRY_ABI, functionName: 'keyHashOf', args: [publicKeyHex] });
  if (onchain !== keyHash) throw new Error('the registry derives a different key hash from this public key than this library does');
  const receipt = await send(conn, rel, { address: registry, abi: REGISTRY_ABI, functionName: 'register', args: [publicKeyHex] });
  return { keyHash, already: false, receipt };
}
