#!/usr/bin/env node
// PQ ACCOUNTS: THE COMMAND LINE (README.md has the walkthrough).
//
// Kinds of command, kept apart on purpose:
//   KEYS       keygen, pubkey, gas-wallet new                   no network
//   SIGN       grant, pay, revoke, revoke-all, rekey, rotate-owner, withdraw, recover, cancel-recovery,
//              schedule-recovery-key      needs one key file; prints an AUTHORIZATION (JSON)
//   CHAIN      create, register, relay, finalize-recovery, finalize-recovery-key, mint-test-tokens, status, verify
//                                                               needs an RPC; writing needs a funded classical wallet
//                                                               (the relayer), which has no authority over any account
// A signing command reads the epoch and nonce from the chain unless --epoch and --nonce are given (then it needs no network
// and can run on a machine that has none). Add --relay to sign and submit in one step.
// Every authorization expires: --expires-in <duration> (default 10m) sets the last moment the account will accept it.
// A key must be in the key registry before an account will take it: `register --pub <public key file>` (anyone may send it;
// create and --relay do it for the keys they introduce).
// Amounts are integers of the token's smallest unit, always.
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, chmodSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as viem from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import * as C from '../src/client.js';
import { createKey, loadKey, publicPart } from '../src/keystore.js';
import { grantProblems, ERC20_ABI, ACCOUNT_ABI } from '../src/protocol.js';
import { startBlockOf, logsChunked } from '../src/audit.js';
import { settings, NETWORKS, DEFAULT_NETWORK } from '../src/network.js';
import { checkArgs } from '../src/args.js';

const USAGE = `usage: pq-account <command> [flags]

Testnet only. Unaudited. Not for real funds.

Keys (no network)
  keygen --role owner|operator|recovery --out <new key file>
  pubkey --key <key file> [--out <file>]            the public half, to hand to someone else
  gas-wallet new --out <new file>                   an ordinary key that pays gas; it has no authority over any account

Chain (writing needs --relayer-key-file <gas wallet file>, or PQ_RELAYER_KEY_FILE)
  create --owner <key or public key file> --recovery <file> --recovery-delay <60s..90d> [--salt <text>] [--predict]
  register --pub <public key file>
  mint-test-tokens --account <a> --amount <units>   the test token's open mint (built-in testnet profile or a local chain)
  status --account <a> [--grant <id>] [--from-block <n>]
  relay --auth <authorization file>
  finalize-recovery --account <a>
  finalize-recovery-key --account <a>
  verify --account <a>                              the same as pq-account-verify
  networks                                          the built-in network profiles

Sign (one key file; prints an authorization, or submits it with --relay)
  grant --account <a> --key <owner key> --operator <public key file> --recipients a,b --max-per-payment <units>
        --total <units> --valid-for <duration> [--grant-id <name or 0x id>] [--token <address>]
  pay --account <a> --key <operator key> --grant <id> --to <address> --amount <units>
  revoke --account <a> --key <owner key> --grant <id>
  revoke-all --account <a> --key <owner key>
  rekey --account <a> --key <owner key> --grant <id> --operator <public key file>
  rotate-owner --account <a> --key <owner key> --new-owner <public key file>
  withdraw --account <a> --key <owner key> --to <address> --amount <units> [--token <address>]
  recover --account <a> --key <recovery key> --new-owner <file> --new-recovery <file>
  cancel-recovery --account <a> --key <owner key>
  schedule-recovery-key --account <a> --key <owner key> --new-recovery <file>

Network
  --network <name>      a built-in profile (${Object.keys(NETWORKS).join(', ')})
  --rpc <url> --chain <id> --factory <address> --token <address>
  --profile <json>      a file holding any of rpc, chainId, account, factory, token, relayerKeyFile
  With none of --network, --rpc, --chain, --profile the profile "${DEFAULT_NETWORK}" is used.
  Flags win over --profile, which wins over the built-in profile.

Signing
  --relay               sign and submit in one step (registers the keys the call introduces first)
  --expires-in <d>      how long the authorization stays usable (default 10m; s, m, h, d)
  --epoch <n> --nonce <n>   sign with no network at all
  --yes                 skip the confirmation, after reviewing the same output
  --out <file>          write the result (with --relay: the full authorization) to a file
A grant can be named: --grant-id demo and --grant demo both mean keccak256("demo").`;

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]; };
const has = (n) => argv.includes(`--${n}`);
const die = (m) => { console.error(m); process.exit(1); };
if (!cmd || cmd === 'help' || has('help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }
const FLAGS = { value: ['network', 'rpc', 'chain', 'profile', 'account', 'factory', 'token', 'registry', 'relayer-key-file', 'out', 'role', 'key', 'owner', 'recovery', 'recovery-delay', 'salt', 'pub', 'amount', 'grant', 'grant-id',
  'from-block', 'auth', 'operator', 'recipients', 'max-per-payment', 'total', 'valid-for', 'valid-until', 'valid-after', 'to', 'new-owner', 'new-recovery', 'expires-in', 'epoch', 'nonce', 'json'],
  bool: ['predict', 'relay', 'yes', 'unsafe-hash', 'quiet'], positional: cmd === 'gas-wallet' ? 2 : 1 };
let S; try { checkArgs(argv, FLAGS); S = settings(argv); } catch (e) { die(`pq-account: ${e.message}`); }
const P = (n, flagName) => S.get(n, flagName);
const need = (v, what) => v ?? die(`missing ${what}`);
const J = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2);
const emit = (v) => { const s = J(v) + '\n'; if (opt('out')) { writeFileSync(opt('out'), s); console.error(`written: ${opt('out')}`); } else process.stdout.write(s); };

const conn = () => C.connect({ rpc: need(P('rpc'), '--rpc'), chainId: need(P('chainId', 'chain'), '--chain') });
// the relayer: an ordinary funded key that pays gas. Its file is read here and its contents are never printed.
function relayerOf(c) {
  const file = need(opt('relayer-key-file') ?? process.env.PQ_RELAYER_KEY_FILE ?? S.profile.relayerKeyFile, '--relayer-key-file (a funded ordinary key, e.g. from `pq-account gas-wallet new`; it has no authority over the account)');
  if (!existsSync(file)) die(`no such relayer key file: ${file}`);
  if (process.platform !== 'win32' && (statSync(file).mode & 0o077)) console.error(`warning: ${file} is readable by other users; chmod 600 it`);
  const k = readFileSync(file, 'utf8').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) die(`${file} does not hold a 32-byte hex private key (0x…)`);
  return C.relayer(c, k);
}
const account = () => viem.getAddress(need(P('account'), '--account'));
const HASH = /^0x[0-9a-f]{64}$/i;
// a grant id is 32 bytes; a name stands for its keccak256, the same in every command
const grantIdOf = (v) => (HASH.test(v) ? v : viem.keccak256(viem.toHex(String(v))));
const keyHashFrom = (flagName) => {
  const v = need(opt(flagName), `--${flagName} (a public key file, or a 0x key hash)`);
  if (HASH.test(v)) {
    // the account takes only hashes the key registry derived from a public key; a bare hash cannot be registered from here
    if (!has('unsafe-hash')) die(`--${flagName} is a bare key hash. Give the public key file instead, so the key can be checked and registered; pass --unsafe-hash only if that key is already in the registry.`);
    return { keyHash: v.toLowerCase() };
  }
  return publicPart(v);
};
function duration(s) { const m = /^(\d+)([smhd]?)$/.exec(String(s)); if (!m) die(`not a duration: ${s}`); return Number(m[1]) * { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[m[2]]; }
async function confirm(text) {
  if (has('yes')) { console.error(text); return; }
  if (!process.stdin.isTTY) die('this needs a person to confirm: run it in a terminal, or pass --yes after reviewing the same output');
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const a = await rl.question(`${text}\nType yes to sign: `); rl.close();
  if (a.trim() !== 'yes') die('not signed');
}
// Before a key signs for an address over the network: the code there must be the pinned PQ account code (src/data/pins.json).
async function requirePinned(c, a, refusal = 'not signing') {
  const insp = await C.inspectAccount(c, a);
  if (!insp.ok) die(`${refusal}: ${a} on chain ${c.chainId} is not a PQ account this package knows (${insp.why})`);
}

// sign `kind` with the key in --key, online or offline, then print or relay the authorization
async function signAndMaybeRelay(kind, role, values, review0, announce = []) {
  const key = loadKey(need(opt('key'), '--key <key file>'), role);
  // the last second the account will accept this authorization, by this machine's clock
  if (values.deadline === undefined) values = { ...values, deadline: Math.floor(Date.now() / 1000) + duration(opt('expires-in', '10m')) };
  const review = review0 ? (w) => `${review0(w)}\n  This authorization can be used until ${new Date(values.deadline * 1000).toISOString()} and not after.` : undefined;
  if (has('relay')) {
    // the keys this call introduces must be in the registry before the account will take them
    const c = conn(); const rel = relayerOf(c); await requirePinned(c, account()); const s = await C.readAccount(c, account());
    for (const k of announce) if (k.publicKey) { const r = await C.registerKey(c, rel, s.registry, k.publicKey); if (!r.already) console.error(`registered key ${r.keyHash}: ${r.receipt.transactionHash}`); }
  } else if (announce.some((k) => k.publicKey)) console.error('note: the account will refuse this until each new key is in the registry (pq-account register --pub <file>), which anyone can send');
  let auth;
  if (opt('epoch') !== undefined && opt('nonce') !== undefined) {
    const where = { chainId: Number(need(P('chainId', 'chain'), '--chain')), account: account(), epoch: Number(opt('epoch')) };
    if (review) await confirm(`${review(where)}\n  (signing for chain ${where.chainId}, epoch ${where.epoch}, nonce ${opt('nonce')})`);
    console.error('note: signed without a network, so the code at the account was not compared with the pinned code; check it with `pq-account status` from a connected machine');
    auth = C.authorize(key.seed, where, kind, BigInt(opt('nonce')), values);
  } else {
    const c = conn();
    await requirePinned(c, account());
    // one read: what is shown for review is exactly what is signed
    auth = await C.authorizeNow(c, key.seed, account(), kind, values, { review: review ? (where, nonce) => confirm(`${review(where)}\n  (signing for chain ${where.chainId}, epoch ${where.epoch}, nonce ${nonce})`) : undefined });
  }
  if (has('relay')) {
    const c = conn(); const rel = relayerOf(c);
    const r = await C.relay(c, rel, auth); console.error(`${kind}: ${r.transactionHash} (block ${r.blockNumber}, ${r.gasUsed} gas)`);
    // the full authorization (public key and signature, about 11 kB) goes to --out; the terminal gets what a person reads
    if (opt('out')) { writeFileSync(opt('out'), J({ ...auth, tx: r.transactionHash }) + '\n'); console.error(`written: ${opt('out')}`); }
    process.stdout.write(J({ kind, chainId: auth.chainId, account: auth.account, epoch: auth.epoch, nonce: auth.nonce, values: auth.values, keyHash: auth.keyHash, tx: r.transactionHash, block: r.blockNumber, gasUsed: r.gasUsed }) + '\n');
  } else emit(auth);
}

const COMMANDS = {
  async keygen() {
    const role = need(opt('role'), '--role owner|operator|recovery');
    const k = createKey(need(opt('out'), '--out <new key file>'), role);
    console.log(J({ role: k.role, alg: k.alg, keyHash: k.keyHash, file: opt('out') }));
    console.error('Back this file up offline now. It is the only copy of the key, and nothing can recover it but the account\'s recovery key.');
  },
  async pubkey() { emit(publicPart(need(opt('key'), '--key <key file>'))); },
  // An ordinary secp256k1 key for paying gas. Written once, mode 0600, never overwritten; only its address is printed.
  async 'gas-wallet'() {
    if (argv[1] !== 'new') die('usage: pq-account gas-wallet new --out <new file>');
    const file = need(opt('out'), '--out <new file>');
    if (existsSync(file)) die(`${file} exists; a key file is never overwritten`);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const k = generatePrivateKey();
    writeFileSync(file, k + '\n', { mode: 0o600, flag: 'wx' });
    chmodSync(file, 0o600);
    process.stdout.write(J({ address: privateKeyToAccount(k).address, ...(S.builtin.faucet ? { faucet: S.builtin.faucet } : {}) }) + '\n');
    console.error(`written: ${file} (mode 0600). This key only pays gas: it has no authority over any account. Fund its address${S.builtin.faucet ? ' from the faucet' : ''}, and keep no more in it than you need.`);
  },
  async networks() { process.stdout.write(J({ default: DEFAULT_NETWORK, networks: NETWORKS }) + '\n'); },

  async create() {
    const c = conn(); const factory = need(P('factory'), '--factory');
    const o = keyHashFrom('owner'), r = keyHashFrom('recovery');
    const cfg = { ownerKeyHash: o.keyHash, recoveryKeyHash: r.keyHash, recoveryDelay: duration(need(opt('recovery-delay'), '--recovery-delay (e.g. 2d; 60 s to 90 d)')), salt: viem.keccak256(viem.toHex(opt('salt', 'default'))) };
    const predicted = await C.predictAddress(c, factory, cfg);
    if (has('predict')) return emit({ account: predicted, ...cfg });
    const rel = relayerOf(c);
    const registry = await C.registryOf(c, factory);
    for (const k of [o, r]) if (k.publicKey) { const x = await C.registerKey(c, rel, registry, k.publicKey); if (!x.already) console.error(`registered key ${x.keyHash}: ${x.receipt.transactionHash}`); }
    const { account: a, receipt } = await C.createAccount(c, rel, factory, cfg);
    const insp = await C.inspectAccount(c, a);
    if (!insp.ok) console.error(`warning: the new account does not match the pinned code (${insp.why}); do not fund it`);
    emit({ account: a, ...cfg, tx: receipt.transactionHash, chainId: c.chain.id, factory, pinnedCode: insp.ok, ...(S.builtin.explorer ? { explorer: `${S.builtin.explorer}/address/${a}` } : {}) });
  },
  async register() { const c = conn(); const k = publicPart(need(opt('pub'), '--pub <public key file>')); const registry = P('registry') || await C.registryOf(c, P('factory') || account()); const r = await C.registerKey(c, relayerOf(c), registry, k.publicKey); emit({ keyHash: k.keyHash, registry, alreadyRegistered: r.already, tx: r.receipt?.transactionHash }); },
  // The test token's open mint, paid for by the relayer. Only where the token is known to be a valueless test token:
  // the built-in testnet profile's own token, or a local development chain.
  async 'mint-test-tokens'() {
    const c = conn(); const a = account(); const amount = BigInt(need(opt('amount'), '--amount <units>'));
    const token = viem.getAddress(need(P('token'), '--token'));
    const profileToken = S.builtin.testnet && S.builtin.testToken && Number(P('chainId', 'chain')) === S.builtin.chainId && viem.getAddress(S.builtin.testToken) === token;
    const localChain = c.local && c.chainId === 31337;
    if (!profileToken && !localChain) die('mint-test-tokens works only with the test token of a built-in testnet profile, or on a local chain (chain 31337 on localhost)');
    if (amount <= 0n) die('--amount must be above zero');
    const rel = relayerOf(c);
    await requirePinned(c, a, 'not minting');
    const r = await C.send(c, rel, { address: token, abi: ERC20_ABI, functionName: 'mint', args: [a, amount] });
    const t = await C.readToken(c, token, a);
    emit({ token, symbol: t.symbol, decimals: t.decimals, account: a, minted: amount, balance: t.balance, tx: r.transactionHash });
  },
  async status() {
    const c = conn(); const a = account();
    const [insp, s] = [await C.inspectAccount(c, a), await C.readAccount(c, a)];
    // every grant the account made, from its Granted events, read from the deployment's first block in ranges the RPC accepts
    const ids = opt('grant') ? [grantIdOf(opt('grant'))] : await (async () => {
      const head = await c.pub.getBlockNumber();
      const from = opt('from-block') !== undefined ? BigInt(opt('from-block')) : (await startBlockOf(c, s.factory, s.registry, head)).block;
      return (await logsChunked(c, { address: a, event: viem.getAbiItem({ abi: ACCOUNT_ABI, name: 'Granted' }) }, from, head)).map((l) => l.args.grantId);
    })().catch(() => null);
    const grants = []; for (const id of ids || []) { const g = await C.readGrant(c, a, id); if (g) grants.push(g); }
    const tokens = [...new Set([...grants.map((g) => g.token), ...(P('token') ? [P('token')] : [])].map((t) => viem.getAddress(t)))];
    emit({ account: s, code: insp, nativeBalance: await c.pub.getBalance({ address: a }), tokens: await Promise.all(tokens.map((t) => C.readToken(c, t, a))), grants, grantsNote: ids ? undefined : 'the RPC would not list events; pass --grant <id> or --from-block' });
  },
  async relay() {
    const c = conn(); const auth = JSON.parse(readFileSync(need(opt('auth'), '--auth <authorization file>'), 'utf8')); const chk = C.checkAuthorization(auth); if (!chk.ok) die(`this authorization is not valid: ${chk.why}`);
    if (Number(auth.chainId) !== c.chainId) die(`this authorization is for chain ${auth.chainId}, and the configured chain is ${c.chainId}`);
    const rel = relayerOf(c);
    await requirePinned(c, auth.account, 'not relaying');
    const r = await C.relay(c, rel, auth); emit({ kind: auth.kind, tx: r.transactionHash, block: r.blockNumber, gasUsed: r.gasUsed });
  },
  async 'finalize-recovery'() { const c = conn(); const rel = relayerOf(c); await requirePinned(c, account(), 'not sending'); const r = await C.finalize(c, rel, account(), 'recovery'); emit({ tx: r.transactionHash, account: await C.readAccount(c, account()) }); },
  async 'finalize-recovery-key'() { const c = conn(); const rel = relayerOf(c); await requirePinned(c, account(), 'not sending'); const r = await C.finalize(c, rel, account(), 'recoveryKey'); emit({ tx: r.transactionHash, account: await C.readAccount(c, account()) }); },
  async verify() { const r = spawnSync(process.execPath, [join(HERE, 'pq-account-verify.mjs'), ...argv.slice(1)], { stdio: 'inherit' }); process.exit(r.status ?? 1); },

  async grant() {
    const op = keyHashFrom('operator');
    const now = Math.floor(Date.now() / 1000);
    const validAfter = Number(opt('valid-after', now - 60));
    const p = { grantId: grantIdOf(opt('grant-id', `grant ${now}`)), operatorKeyHash: op.keyHash, token: viem.getAddress(need(P('token'), '--token')),
      recipients: need(opt('recipients'), '--recipients a,b,...').split(',').map((x) => viem.getAddress(x.trim())), maxPerPayment: BigInt(need(opt('max-per-payment'), '--max-per-payment')), totalAllowance: BigInt(need(opt('total'), '--total')),
      validAfter, validUntil: opt('valid-until') ? Number(opt('valid-until')) : validAfter + duration(need(opt('valid-for'), '--valid-for (e.g. 7d) or --valid-until <unix seconds>')) };
    const bad = grantProblems(p, { account: account() }); if (bad.length) die(`this grant would be refused: ${bad.join('; ')}`);
    await signAndMaybeRelay('grant', 'owner', p, (w) => [
      'YOU ARE ABOUT TO SIGN THIS MANDATE', `  chain            ${w.chainId}`, `  account          ${w.account}  (epoch ${w.epoch})`, `  grant id         ${p.grantId}`, `  operator key     ${p.operatorKeyHash}`,
      `  token            ${p.token}`, `  recipients       ${p.recipients.join(', ')}`, `  at most          ${p.maxPerPayment} units per payment`, `  at most          ${p.totalAllowance} units in total, for the grant's whole life`,
      `  valid            ${new Date(p.validAfter * 1000).toISOString()} to ${new Date(p.validUntil * 1000).toISOString()}`,
      '  The operator key can move up to the total to these recipients and can do nothing else. The cap is this grant\'s alone: other live grants add to it.'].join('\n'), [op]);
  },
  async pay() { const now = Math.floor(Date.now() / 1000); await signAndMaybeRelay('pay', 'operator', { grantId: grantIdOf(need(opt('grant'), '--grant <id>')), to: viem.getAddress(need(opt('to'), '--to')), amount: BigInt(need(opt('amount'), '--amount')), deadline: now + duration(opt('expires-in', opt('valid-for', '10m'))), ...(opt('token') ? { token: viem.getAddress(opt('token')) } : {}) }); },
  async revoke() { const grantId = grantIdOf(need(opt('grant'), '--grant <id>')); await signAndMaybeRelay('revoke', 'owner', { grantId }, (w) => `Grant ${grantId} of ${w.account} ends now, for good.`); },
  async 'revoke-all'() { await signAndMaybeRelay('revokeAll', 'owner', {}, (w) => `Every grant of ${w.account} ends now, for good.`); },
  async rekey() { const op = keyHashFrom('operator'); const grantId = grantIdOf(need(opt('grant'), '--grant <id>')); await signAndMaybeRelay('rekeyGrant', 'owner', { grantId, newOperatorKeyHash: op.keyHash }, (w) => `Grant ${grantId} of ${w.account} passes to the operator key ${op.keyHash}, with whatever is left of its allowance. The key it names now stops working.`, [op]); },
  async 'rotate-owner'() { const n = keyHashFrom('new-owner'); await signAndMaybeRelay('rotateOwner', 'owner', { newOwnerKeyHash: n.keyHash }, (w) => `The owner of ${w.account} becomes the key ${n.keyHash}. The key signing this stops being the owner.`, [n]); },
  async withdraw() { const v = { token: viem.getAddress(need(P('token'), '--token')), to: viem.getAddress(need(opt('to'), '--to')), amount: BigInt(need(opt('amount'), '--amount')) }; await signAndMaybeRelay('withdraw', 'owner', v, (w) => `Withdraw ${v.amount} units of ${v.token} from ${w.account} to ${v.to}.`); },
  async recover() { const o = keyHashFrom('new-owner'), r = keyHashFrom('new-recovery'); await signAndMaybeRelay('initiateRecovery', 'recovery', { newOwnerKeyHash: o.keyHash, newRecoveryKeyHash: r.keyHash }, (w) => `Start a recovery of ${w.account}: after the delay, its owner key becomes ${o.keyHash}, its recovery key ${r.keyHash}, and every grant ends. The current owner key can cancel until then.`, [o, r]); },
  async 'cancel-recovery'() { await signAndMaybeRelay('cancelRecovery', 'owner', {}, (w) => `Cancel the recovery now pending on ${w.account}.`); },
  async 'schedule-recovery-key'() { const r = keyHashFrom('new-recovery'); await signAndMaybeRelay('scheduleRecoveryKey', 'owner', { newRecoveryKeyHash: r.keyHash }, (w) => `Schedule ${r.keyHash} as the recovery key of ${w.account}, after the delay. The current recovery key cannot stop this; a recovery it has started is dropped when the change takes effect.`, [r]); },
};

if (!COMMANDS[cmd]) die(`pq-account: no such command: ${cmd}\n\n${USAGE}`);
try { await COMMANDS[cmd](); } catch (e) { die(`pq-account ${cmd}: ${e.message}`); }
