// PQ ACCOUNTS: THE OPERATOR'S SIGNER (docs/AGENTS.md). A small local HTTP service that holds ONE operator key
// for ONE grant of ONE account and does one thing with it: sign a payment under that grant. It is what an agent talks to
// instead of holding a key. It has no owner key, no recovery key, and no endpoint that could use one.
//
// What it protects, and what it does not. The agent never sees the key, so a prompt-injected or misbehaving agent cannot
// copy it, sign something else with it, or keep using it after this process is stopped. What the agent CAN do is ask
// for payments, and every one that the grant allows will be signed: the limit on the damage is the grant, enforced by
// the account on chain, plus the tighter local limits below. That protection is only as good as the separation: run
// this as a different OS user (or on a different machine) from the agent, with the key file readable by that user
// alone. An agent that can read the key file, this process's memory or its token file has the key.
//
//   GET  /v1/status   the grant as the chain has it, and this signer's own limits       (bearer token)
//   POST /v1/pay      { "to": address, "amount": "units" }  ->  signs, and relays if a relayer is configured
//   GET  /healthz     no auth; says only that it is up
// Listens on 127.0.0.1 only. Requests are handled one at a time, because a grant's nonce is.
import http from 'node:http';
import { timingSafeEqual, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import * as viem from 'viem';
import * as C from './client.js';

export function loadOrCreateToken(path) {
  if (existsSync(path)) {
    if (process.platform !== 'win32' && (statSync(path).mode & 0o077)) throw new Error(`${path} is readable by other users: chmod 600 it, or delete it to have a new token made`);
    const t = readFileSync(path, 'utf8').trim();
    if (t.length < 32) throw new Error(`${path} does not hold a token of at least 32 characters: delete it to have a new one made`);
    return t;
  }
  const t = randomBytes(32).toString('hex');
  writeFileSync(path, t + '\n', { mode: 0o600, flag: 'wx' });
  return t;
}

/// cfg: { conn, key (loaded operator key), account, grantId, token (bearer), relayer?, limits?: { maxPerRequest, recipients, perMinute }, validFor? (s), log? }
export function createSigner(cfg) {
  const log = cfg.log || (() => {});
  const limits = cfg.limits || {};
  const allowed = limits.recipients ? new Set(limits.recipients.map((x) => x.toLowerCase())) : null;
  if (typeof cfg.token !== 'string' || cfg.token.length < 32) throw new Error('the signer needs a bearer token of at least 32 characters');
  const tokenBuf = Buffer.from(cfg.token);
  let outstanding = null; // the last authorization signed and not yet seen on chain
  let chain = Promise.resolve();
  const recent = [];
  const authed = (req) => { const m = /^Bearer (.+)$/.exec(String(req.headers.authorization || '')); if (!m) return false; const h = Buffer.from(m[1]); return h.length === tokenBuf.length && timingSafeEqual(h, tokenBuf); };
  const send = (res, code, body) => { const s = JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)); res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(s); };

  async function status() {
    const [a, g] = [await C.readAccount(cfg.conn, cfg.account), await C.readGrant(cfg.conn, cfg.account, cfg.grantId)];
    if (!g) return { ok: false, why: 'the account has no such grant' };
    const mine = g.operatorKeyHash === cfg.key.keyHash;
    const now = Number((await cfg.conn.pub.getBlock()).timestamp);
    const t = await C.readToken(cfg.conn, g.token, cfg.account);
    return { ok: g.live && mine && g.epoch === a.epoch, why: !mine ? 'the grant names another operator key (rotated?)' : !g.live ? 'the grant is not live (revoked, expired, not started, or the account was recovered)' : undefined,
      chainId: a.chainId, account: a.account, grantId: cfg.grantId, operatorKeyHash: cfg.key.keyHash, token: { address: g.token, symbol: t.symbol, decimals: t.decimals, accountBalance: t.balance },
      recipients: g.recipients.filter((r) => !allowed || allowed.has(r.toLowerCase())), maxPerPayment: limits.maxPerRequest && BigInt(limits.maxPerRequest) < g.maxPerPayment ? BigInt(limits.maxPerRequest) : g.maxPerPayment,
      totalAllowance: g.totalAllowance, spent: g.spent, remaining: g.remaining, nonce: g.nonce, validAfter: g.validAfter, validUntil: g.validUntil, chainTime: now, relays: !!cfg.relayer };
  }

  async function pay(body) {
    let to, amount;
    try { to = viem.getAddress(body.to); amount = BigInt(body.amount); } catch { return [400, { error: 'bad-request', detail: 'give "to" (an address) and "amount" (an integer of token units, as a string)' }]; }
    if (amount <= 0n) return [400, { error: 'bad-request', detail: 'amount must be above zero' }];
    const s = await status();
    if (!s.ok) return [409, { error: 'grant-not-usable', detail: s.why }];
    // this machine's clock bounds the deadline: an RPC that lies about the time cannot get a long-lived signature
    const local = Math.floor(Date.now() / 1000);
    if (!cfg.conn.local && Math.abs(s.chainTime - local) > 300) return [502, { error: 'clock-mismatch', detail: `the RPC's block time and this machine's clock differ by ${Math.abs(s.chainTime - local)} s` }];
    // one payment in flight at a time: a retry after a slow relay must not become a second payment
    if (outstanding && s.nonce === outstanding.nonce && s.chainTime <= outstanding.deadline) return [409, { error: 'payment-pending', detail: `a payment signed with nonce ${outstanding.nonce} is not on chain yet and is valid until ${outstanding.deadline}; wait for it or for its deadline`, authorization: outstanding.auth }];
    // the signer's own limits, then the grant's (the account enforces the grant's again; these answers just come sooner)
    if (!s.recipients.map((x) => x.toLowerCase()).includes(to.toLowerCase())) return [403, { error: 'recipient-not-allowed', detail: `allowed: ${s.recipients.join(', ')}` }];
    if (amount > s.maxPerPayment) return [403, { error: 'over-payment-limit', detail: `at most ${s.maxPerPayment} units a payment` }];
    if (amount > s.remaining) return [403, { error: 'over-allowance', detail: `${s.remaining} units remain` }];
    if (limits.perMinute) { const t = Date.now(); while (recent.length && recent[0] < t - 60_000) recent.shift(); if (recent.length >= limits.perMinute) return [429, { error: 'rate-limited', detail: `at most ${limits.perMinute} payments a minute` }]; recent.push(t); }
    const auth = await C.authorizeNow(cfg.conn, cfg.key.seed, cfg.account, 'pay', { grantId: cfg.grantId, to, amount, deadline: s.chainTime + (cfg.validFor || 120) });
    outstanding = { nonce: BigInt(auth.nonce), deadline: Number(auth.values.deadline), auth };
    log(`signed: pay ${amount} to ${to} (nonce ${auth.nonce})`);
    if (!cfg.relayer) return [200, { signed: true, relayed: false, authorization: auth }];
    try {
      const r = await C.relay(cfg.conn, cfg.relayer, auth);
      log(`relayed: ${r.transactionHash}`);
      return [200, { signed: true, relayed: true, tx: r.transactionHash, block: r.blockNumber, to, amount, nonce: auth.nonce }];
    } catch (e) { return [502, { error: 'relay-failed', detail: e.message, authorization: auth }]; }
  }

  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true });
    if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
    if (req.method === 'GET' && req.url === '/v1/status') return status().then((s) => send(res, 200, s), (e) => send(res, 502, { error: 'chain-unreachable', detail: e.message }));
    if (req.method === 'POST' && req.url === '/v1/pay') {
      let raw = ''; req.on('data', (d) => { raw += d; if (raw.length > 4096) req.destroy(); });
      req.on('end', () => {
        let body; try { body = JSON.parse(raw); } catch { return send(res, 400, { error: 'bad-request', detail: 'not JSON' }); }
        chain = chain.then(() => pay(body)).then(([code, out]) => send(res, code, out), (e) => send(res, 502, { error: 'failed', detail: e.message }));
      });
      return undefined;
    }
    return send(res, 404, { error: 'not-found' });
  });
  return { server, status, listen: (port) => new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server.address().port))), close: () => new Promise((ok) => server.close(ok)) };
}
