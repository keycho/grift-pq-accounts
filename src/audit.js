// PQ ACCOUNTS: independent verification of an account's whole history from chain data (README.md, Verify).
//
// It trusts: the RPC's blocks, transactions, receipts and logs (run it against a node you trust, or two), FIPS 204 as
// implemented by @noble/post-quantum, and this package's statement of the rules (model.js, protocol.js).
// It does NOT trust: the on-chain ML-DSA verifier (every signature is checked again here, by a different implementation,
// against the standard 1,952-byte public key), the account's own view functions for anything but the final comparison,
// any web site, or any server.
//
// What it does: reads the code at the account and what it points to; finds the account's creation; collects every
// transaction that emitted an event from the account; decodes each call; rebuilds the message that call must have
// signed from the replayed state; checks the ML-DSA-65 signature off chain; applies the rules; compares each
// transaction's events and token transfers with what the rules say; and finally compares the replayed state and the
// token outflows with the chain's.
import * as viem from 'viem';
import { ACCOUNT_ABI, FACTORY_ABI, REGISTRY_ABI, ERC20_ABI, message, contextFor } from './protocol.js';
import { createRequire } from 'node:module';
import { verify, expandKey, keyHashOf, fromHex, hex } from './mldsa.js';
import * as M from './model.js';
import { inspectAccount, readAccount, readGrant } from './client.js';

const DEPLOYMENTS = createRequire(import.meta.url)('./data/deployments.json');

const TRANSFER = viem.getAbiItem({ abi: ERC20_ABI, name: 'Transfer' });

export async function logsChunked(conn, params, from, to, step = 50_000n) {
  const out = [];
  for (let a = from; a <= to;) {
    const b = a + step - 1n > to ? to : a + step - 1n;
    try { out.push(...await conn.pub.getLogs({ ...params, fromBlock: a, toBlock: b })); a = b + 1n; } catch (e) { if (step <= 500n) throw e; step /= 4n; }
  }
  return out;
}

/// Where to start reading: the block the key registry was deployed in (the factory came after it, and nothing about an
/// account or its keys predates the registry). Known deployments are listed in src/data/deployments.json; for
/// any other, the block is found by asking the node when the registry's code first existed (which needs a node that keeps
/// old state).
export async function startBlockOf(conn, factory, registry, head) {
  const known = (DEPLOYMENTS.deployments || []).find((d) => d.chainId === conn.chainId && d.factory.toLowerCase() === factory.toLowerCase());
  if (known) return { block: BigInt(known.fromBlock), how: `the recorded deployment block of this factory (${known.name})` };
  let lo = 0n, hi = head;
  try {
    while (lo < hi) { const mid = (lo + hi) / 2n; const code = await conn.pub.getCode({ address: registry, blockNumber: mid }); if (code && code !== '0x') hi = mid; else lo = mid + 1n; }
  } catch (e) { throw new Error(`this factory (${factory}) is not a recorded deployment and the node would not say when its key registry was deployed (${e.shortMessage || e.message}); give --from-block, at or before the block the key registry was deployed in`); }
  return { block: lo, how: 'the first block at which the node shows the key registry\'s code' };
}

export async function audit(conn, account, { fromBlock, toBlock, log = () => {} } = {}) {
  account = viem.getAddress(account);
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, ...(detail ? { detail } : {}) }); log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? ': ' + detail : ''}`); return !!ok; };
  const report = { type: 'grift.world/pq-account-audit/v2', account, chainId: await conn.pub.getChainId(), checks, notes: [], transactions: [] };
  const head = toBlock ?? await conn.pub.getBlockNumber();
  report.asOfBlock = head.toString();

  // ---- 1. code ----------------------------------------------------------------------------------------------------------
  const insp = await inspectAccount(conn, account);
  report.code = insp;
  if (!check('the address is an EIP-1167 clone of the pinned implementation, made by the pinned factory code, on the pinned verifier, key registry and Keccak helper', insp.ok, insp.why)) return finish(report);

  // ---- 2. creation ------------------------------------------------------------------------------------------------------
  let start = fromBlock;
  if (start === undefined) { const s = await startBlockOf(conn, insp.factory, insp.registry, head); start = s.block; report.notes.push(`history read from block ${start}: ${s.how}`); }
  else report.notes.push(`history read from block ${start}, as asked; a start after the key registry's deployment can miss key registrations and the creation, and the checks below then fail`);
  report.fromBlock = start.toString();
  const created = await logsChunked(conn, { address: insp.factory, event: viem.getAbiItem({ abi: FACTORY_ABI, name: 'AccountCreated' }), args: { account } }, start, head);
  if (!check('the factory recorded this account\'s creation exactly once', created.length === 1, `${created.length} AccountCreated events in the range (give --from-block at or before the creation)`)) return finish(report);
  const c = created[0].args;
  report.creation = { tx: created[0].transactionHash, block: created[0].blockNumber.toString(), ownerKeyHash: c.ownerKeyHash, recoveryKeyHash: c.recoveryKeyHash, recoveryDelay: Number(c.recoveryDelay), salt: c.salt };
  const predicted = await conn.pub.readContract({ address: insp.factory, abi: FACTORY_ABI, functionName: 'addressOf', args: [c.ownerKeyHash, c.recoveryKeyHash, c.recoveryDelay, c.salt] });
  check('the address is the one its creation parameters determine', predicted === account);
  // ---- 3. the key registry: every public key it recorded, and its on-chain derivation checked here by other code ---------
  // The registry derived each key's on-chain form from the 1,952-byte public key in its event. This recomputes that form
  // with this package's JavaScript and requires the same hash, and looks at the key itself.
  const keys = new Map();
  const regLogs = await logsChunked(conn, { address: insp.registry, event: viem.getAbiItem({ abi: REGISTRY_ABI, name: 'KeyRegistered' }) }, start, head);
  const pos = (l) => [l.blockNumber, BigInt(l.transactionIndex), BigInt(l.logIndex)];
  const before = (a, b) => a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];
  const registrations = regLogs.map((l) => ({ keyHash: l.args.keyHash, publicKey: l.args.publicKey, tx: l.transactionHash, at: pos(l) }));
  report.registry = { address: insp.registry, keysRegistered: registrations.length };
  let regI = 0;
  const registerUpTo = (at, target) => { for (; regI < registrations.length && before(registrations[regI].at, at); regI++) { const r = registrations[regI]; if (!keys.has(r.keyHash)) keys.set(r.keyHash, { publicKey: r.publicKey, source: `registered in ${r.tx}` }); if (target) M.register(target, r.keyHash); } };
  registerUpTo(pos(created[0]));
  const state = M.create({ account, ownerKeyHash: c.ownerKeyHash, recoveryKeyHash: c.recoveryKeyHash, recoveryDelay: Number(c.recoveryDelay), registered: [...keys.keys()] });
  if (!check('the creation parameters are ones the rules allow, and both keys were in the registry before the account existed', !!state, 'the owner or recovery key has no KeyRegistered event before the creation in the range read')) return finish(report);

  // ---- 4. every transaction that touched the account ----------------------------------------------------------------------
  const logs = await logsChunked(conn, { address: account }, created[0].blockNumber, head);
  const byTx = new Map();
  for (const l of logs) { if (!byTx.has(l.transactionHash)) byTx.set(l.transactionHash, []); byTx.get(l.transactionHash).push(l); }
  const order = [...byTx.keys()].sort((a, b) => { const x = byTx.get(a)[0], y = byTx.get(b)[0]; return x.blockNumber === y.blockNumber ? x.transactionIndex - y.transactionIndex : x.blockNumber < y.blockNumber ? -1 : 1; });
  const outflow = new Map(); // token -> total the rules say left
  let sigs = 0;
  for (const hash of order) {
    const [tx, receipt] = await Promise.all([conn.pub.getTransaction({ hash }), conn.pub.getTransactionReceipt({ hash })]);
    registerUpTo([receipt.blockNumber, BigInt(receipt.transactionIndex), 0n], state);
    const block = await conn.pub.getBlock({ blockNumber: receipt.blockNumber });
    const now = Number(block.timestamp);
    const events = byTx.get(hash).map((l) => { try { return viem.decodeEventLog({ abi: ACCOUNT_ABI, data: l.data, topics: l.topics }); } catch { return { eventName: '?' }; } });
    const T = { tx: hash, block: receipt.blockNumber.toString(), time: now, relayer: tx.from, gasUsed: receipt.gasUsed.toString(), events: events.map((e) => e.eventName) };
    report.transactions.push(T);
    if (hash === report.creation.tx) { T.call = 'create (through the factory)'; T.after = snapshot(state); check(`${hash.slice(0, 10)} creation emitted Created and nothing else`, events.length === 1 && events[0].eventName === 'Created'); continue; }
    if (!tx.to || viem.getAddress(tx.to) !== account) { check(`${hash.slice(0, 10)} was sent to the account directly`, false, `it was sent to ${tx.to}; a call made through another contract cannot be decoded from the transaction alone`); continue; }
    let d; try { d = viem.decodeFunctionData({ abi: ACCOUNT_ABI, data: tx.input }); } catch { check(`${hash.slice(0, 10)} is a call this account has`, false); continue; }
    const a = M.argsOf(d.functionName, d.args);
    T.call = d.functionName; T.values = a.values;
    let presented = null;
    if (a.key) {
      presented = viem.keccak256(a.key);
      T.keyHash = presented;
      const known = keys.get(presented);
      if (!check(`${hash.slice(0, 10)} ${d.functionName}: the key it presents is in the registry, with its standard public key`, !!known, 'no KeyRegistered event in the range read carries this key (the range starts after its registration, or the history is incomplete)')) continue;
      check(`${hash.slice(0, 10)} ${d.functionName}: the expanded key in the transaction is the expansion of that public key`, hex(expandKey(fromHex(known.publicKey))) === a.key.toLowerCase());
    }
    const where = { chainId: report.chainId, account, epoch: state.epoch };
    const err = M.apply(state, now, d.functionName, a.values, presented, (kind, nonce, values) => {
      sigs++;
      const msg = message(where, kind, nonce, values);
      T.kind = kind; T.nonce = nonce.toString(); T.messageHash = viem.keccak256(msg);
      return verify(fromHex(keys.get(presented).publicKey), msg, contextFor(kind), fromHex(a.signature));
    });
    T.signatureVerifiedOffChain = a.key ? err === null : undefined;
    // the account as the rules leave it after this transaction (compared with the chain once, at the end)
    T.after = snapshot(state);
    check(`${hash.slice(0, 10)} ${d.functionName}: ${a.key ? 'its ML-DSA-65 signature verifies off chain over the message the rules require, and ' : ''}the rules accept it`, err === null, err);
    // events and token movement
    const names = events.map((e) => e.eventName).join(',');
    const expectEvent = { pay: 'Paid', grant: 'Granted', revoke: 'Revoked', revokeAll: 'RevokedAll', rekeyGrant: 'GrantRekeyed', rotateOwner: 'OwnerRotated', withdraw: 'Withdrawn', cancelRecovery: 'RecoveryCancelled', scheduleRecoveryKey: 'RecoveryKeyChangeScheduled', finalizeRecoveryKey: 'RecoveryKeyChanged', initiateRecovery: 'RecoveryInitiated', finalizeRecovery: 'Recovered'}[d.functionName];
    check(`${hash.slice(0, 10)} ${d.functionName}: it emitted ${expectEvent} and nothing else`, names === expectEvent, names);
    if (d.functionName === 'pay' || d.functionName === 'withdraw') {
      const token = d.functionName === 'pay' ? state.grants.get(a.values.grantId)?.token : a.values.token.toLowerCase();
      const moved = receipt.logs.filter((l) => l.address.toLowerCase() === token).map((l) => { try { return viem.decodeEventLog({ abi: [TRANSFER], data: l.data, topics: l.topics }).args; } catch { return null; } }).filter((x) => x && x.from.toLowerCase() === account.toLowerCase());
      check(`${hash.slice(0, 10)} ${d.functionName}: the token moved exactly ${a.values.amount} from the account to ${a.values.to}, once`, moved.length === 1 && moved[0].to.toLowerCase() === a.values.to.toLowerCase() && moved[0].value === a.values.amount);
      outflow.set(token, (outflow.get(token) || 0n) + a.values.amount);
      T.token = token; T.amount = a.values.amount.toString(); T.to = a.values.to;
    }
  }
  report.signaturesVerifiedOffChain = sigs;

  // ---- 5. the replayed state is the chain's state -------------------------------------------------------------------------
  const live = await readAccount(conn, account, { blockNumber: head });
  const same = live.epoch === state.epoch && live.ownerKeyHash === state.ownerKeyHash && live.recoveryKeyHash === state.recoveryKeyHash && live.ownerNonce === state.ownerNonce && live.recoveryNonce === state.recoveryNonce
    && (live.pendingRecovery?.readyAt ?? 0) === (state.pendingRecovery?.readyAt ?? 0) && (live.pendingRecovery?.newOwnerKeyHash ?? null) === (state.pendingRecovery?.newOwnerKeyHash ?? null)
    && (live.pendingRecovery?.newRecoveryKeyHash ?? null) === (state.pendingRecovery?.newRecoveryKeyHash ?? null)
    && (live.pendingRecoveryKey?.readyAt ?? 0) === (state.pendingRecoveryKey?.readyAt ?? 0) && (live.pendingRecoveryKey?.newRecoveryKeyHash ?? null) === (state.pendingRecoveryKey?.newRecoveryKeyHash ?? null);
  check('replaying the history gives the account\'s current keys, epoch, nonces and pending recovery', same);
  report.grants = [];
  for (const [id, g] of state.grants) {
    const onchain = await readGrant(conn, account, id, { blockNumber: head });
    const ok = onchain && onchain.spent === g.spent && onchain.nonce === g.nonce && onchain.revoked === g.revoked && onchain.epoch === g.epoch && onchain.operatorKeyHash === g.operatorKeyHash && onchain.totalAllowance === g.totalAllowance && onchain.maxPerPayment === g.maxPerPayment
      && onchain.token.toLowerCase() === g.token && onchain.recipients.map((x) => x.toLowerCase()).join() === g.recipients.join() && onchain.validAfter === g.validAfter && onchain.validUntil === g.validUntil;
    check(`grant ${id.slice(0, 10)}: replayed limits, spent and nonce are the chain's, and spent (${g.spent}) is within the allowance (${g.totalAllowance})`, ok && g.spent <= g.totalAllowance);
    const paidHere = state.paid.filter((p) => p.grantId === id);
    check(`grant ${id.slice(0, 10)}: its ${paidHere.length} payments sum to spent, each within the per-payment limit and to a listed recipient`, paidHere.reduce((x, p) => x + p.amount, 0n) === g.spent && paidHere.every((p) => p.amount <= g.maxPerPayment && g.recipients.includes(p.to)));
    report.grants.push({ grantId: id, ...g, live: onchain?.live });
  }
  // ---- 6. nothing left the account any other way --------------------------------------------------------------------------
  report.tokens = [];
  const tokens = new Set([...outflow.keys(), ...[...state.grants.values()].map((g) => g.token)]);
  for (const token of tokens) {
    const out = await logsChunked(conn, { address: token, event: TRANSFER, args: { from: account } }, created[0].blockNumber, head);
    const total = out.reduce((x, l) => x + l.args.value, 0n);
    const balance = await conn.pub.readContract({ address: token, abi: ERC20_ABI, functionName: 'balanceOf', args: [account], blockNumber: head });
    const allowanceLogs = await logsChunked(conn, { address: token, event: viem.getAbiItem({ abi: viem.parseAbi(['event Approval(address indexed owner, address indexed spender, uint256 value)']), name: 'Approval' }), args: { owner: account } }, created[0].blockNumber, head);
    check(`token ${token.slice(0, 10)}: every transfer out of the account (${total}) is a payment or withdrawal the rules accepted (${outflow.get(token) || 0n}), and the account never approved a spender`, total === (outflow.get(token) || 0n) && allowanceLogs.length === 0);
    report.tokens.push({ token, balance, transferredOut: total, byPaymentsAndWithdrawals: outflow.get(token) || 0n });
  }
  // any token at all: a transfer out of the account that no accepted payment or withdrawal explains
  try {
    const all = await logsChunked(conn, { event: TRANSFER, args: { from: account } }, created[0].blockNumber, head);
    const strays = all.filter((l) => !tokens.has(l.address.toLowerCase()));
    check(`no token outside the account's grants and withdrawals ever left it (${all.length} transfers out seen across all tokens)`, strays.length === 0, strays.slice(0, 3).map((l) => `${l.address} in ${l.transactionHash}`).join(', '));
  } catch (e) { report.notes.push(`the RPC would not search transfers across all tokens (${e.shortMessage || e.message}); only the tokens named in grants and withdrawals were checked`); }
  // ---- 7. every key that holds authority now is the expansion of a well-formed ML-DSA-65 public key ------------------------
  // The chain binds a key by the hash of its expanded form and the on-chain verifier checks only that form's length; the
  // registry is what stands between an account and bytes that are no key. Each key in authority must have a registered
  // public key whose expansion, recomputed here, has that hash, and no all-zero t1 polynomial. This says nothing about how
  // the key was generated or who holds its secret.
  const holders = [['owner', state.ownerKeyHash], ['recovery', state.recoveryKeyHash],
    ...(state.pendingRecovery ? [['pending owner', state.pendingRecovery.newOwnerKeyHash], ['pending recovery', state.pendingRecovery.newRecoveryKeyHash]] : []),
    ...(state.pendingRecoveryKey ? [['scheduled recovery', state.pendingRecoveryKey.newRecoveryKeyHash]] : []),
    ...[...state.grants].filter(([, g]) => !g.revoked && g.epoch === state.epoch).map(([id, g]) => [`operator of grant ${id.slice(0, 10)}`, g.operatorKeyHash])];
  registerUpTo([head + 1n, 0n, 0n], state);
  const wellFormed = (kh) => { const k = keys.get(kh); if (!k) return 'no KeyRegistered event carries it'; const pk = fromHex(k.publicKey); if (pk.length !== 1952) return 'its public key is not 1,952 bytes'; if (keyHashOf(pk) !== kh) return 'the registry\'s hash is not the hash this library derives from the public key'; for (let i = 0; i < 6; i++) if (pk.subarray(32 + 320 * i, 352 + 320 * i).every((b) => b === 0)) return 'a t1 polynomial is all zero'; return null; };
  for (const [role, kh] of holders) { const why = wellFormed(kh); check(`the ${role} key ${kh.slice(0, 10)} is registered, and is the expansion of a well-formed ML-DSA-65 public key (recomputed off chain)`, !why, why); }
  report.keys = holders.map(([role, keyHash]) => ({ role, keyHash, publicKey: keys.get(keyHash)?.publicKey ?? null }));
  const native = await conn.pub.getBalance({ address: account, blockNumber: head });
  if (native !== 0n) report.notes.push(`the account's address holds ${native} wei of native coin; the account has no code that can send it, so it is stuck there (anyone can force coin into any address)`);
  report.state = { epoch: state.epoch, ownerKeyHash: state.ownerKeyHash, recoveryKeyHash: state.recoveryKeyHash, ownerNonce: state.ownerNonce, recoveryNonce: state.recoveryNonce, pendingRecovery: state.pendingRecovery, pendingRecoveryKey: state.pendingRecoveryKey };
  return finish(report);
}

const snapshot = (s) => ({ epoch: s.epoch, ownerKeyHash: s.ownerKeyHash, recoveryKeyHash: s.recoveryKeyHash, ownerNonce: s.ownerNonce.toString(), recoveryNonce: s.recoveryNonce.toString(),
  pendingRecovery: s.pendingRecovery ? { ...s.pendingRecovery } : null, pendingRecoveryKey: s.pendingRecoveryKey ? { ...s.pendingRecoveryKey } : null,
  grants: [...s.grants].map(([grantId, g]) => ({ grantId, operatorKeyHash: g.operatorKeyHash, spent: g.spent.toString(), totalAllowance: g.totalAllowance.toString(), maxPerPayment: g.maxPerPayment.toString(), revoked: g.revoked, epoch: g.epoch, live: !g.revoked && g.epoch === s.epoch })) });

function finish(report) {
  report.ok = report.checks.every((c) => c.ok);
  report.passed = report.checks.filter((c) => c.ok).length;
  report.failed = report.checks.length - report.passed;
  return report;
}
