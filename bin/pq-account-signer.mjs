#!/usr/bin/env node
// PQ ACCOUNTS: run the operator's signer (src/signer.js; docs/AGENTS.md).
// Run it as a user the agent is not. It prints where it listens and where its bearer token is, never the token or the key.
import { readFileSync } from 'node:fs';
import { keccak256, toHex } from 'viem';
import * as C from '../src/client.js';
import { loadKey } from '../src/keystore.js';
import { createSigner, loadOrCreateToken } from '../src/signer.js';
import { settings, DEFAULT_NETWORK } from '../src/network.js';
import { checkArgs } from '../src/args.js';

const USAGE = `usage: pq-account-signer --key <operator key file> --account <address> --grant <grant id>
         [--network <name> | --rpc <url> --chain <id> | --profile <json>]
         [--port 8791] [--token-file <file>] [--relayer-key-file <file>]
         [--max-per-request <units>] [--recipients a,b] [--per-minute <n>] [--valid-for <seconds>]

A local HTTP service that holds ONE operator key for ONE grant and signs payments under it.
Listens on 127.0.0.1 only, behind a bearer token kept in a 0600 file (default: <key file>.signer-token).
With --relayer-key-file it also submits each payment; without it, it returns the signed authorization.
With no --rpc, --chain or --profile it uses the built-in network "${DEFAULT_NETWORK}".

  GET  /healthz     no auth; says only that it is up
  GET  /v1/status   the grant as the chain has it, and this signer's limits   (bearer token)
  POST /v1/pay      { "to": address, "amount": "units" }                      (bearer token)`;

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }
const die = (m) => { console.error(m); process.exit(1); };
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]; };
let S; try { checkArgs(argv, { value: ['network', 'rpc', 'chain', 'profile', 'key', 'account', 'grant', 'port', 'token-file', 'relayer-key-file', 'max-per-request', 'recipients', 'per-minute', 'valid-for'] }); S = settings(argv); } catch (e) { die(`pq-account-signer: ${e.message}`); }
const need = (v, what) => v ?? die(`missing ${what}\n\n${USAGE}`);
const keyFile = need(opt('key'), '--key');
const account = need(S.get('account'), '--account');
// a grant id is 32 bytes; a name stands for its keccak256, as in pq-account
const grantArg = need(opt('grant'), '--grant');
const grantId = /^0x[0-9a-f]{64}$/i.test(grantArg) ? grantArg : keccak256(toHex(String(grantArg)));
let conn, key, token;
const tokenFile = opt('token-file', `${keyFile}.signer-token`);
try {
  conn = C.connect({ rpc: need(S.get('rpc'), '--rpc'), chainId: Number(need(S.get('chainId', 'chain'), '--chain')) });
  key = loadKey(keyFile, 'operator');
  token = loadOrCreateToken(tokenFile);
} catch (e) { die(`pq-account-signer: ${e.message}`); }
// the account must be the pinned code before this key signs anything for it
const insp = await C.inspectAccount(conn, account).catch((e) => ({ ok: false, why: e.shortMessage || e.message }));
if (!insp.ok) die(`pq-account-signer: not starting: ${account} is not a PQ account this package knows (${insp.why})`);
const relayerFile = opt('relayer-key-file') ?? process.env.PQ_RELAYER_KEY_FILE ?? S.profile.relayerKeyFile;
let relayer = null;
if (relayerFile) {
  let k; try { k = readFileSync(relayerFile, 'utf8').trim(); } catch (e) { die(`pq-account-signer: cannot read the relayer key file: ${e.code || e.message}`); }
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) die(`pq-account-signer: ${relayerFile} does not hold a 32-byte hex private key (0x…)`);
  relayer = C.relayer(conn, k);
}
const signer = createSigner({ conn, key, account, grantId, token, relayer,
  limits: { maxPerRequest: opt('max-per-request'), recipients: opt('recipients')?.split(','), perMinute: opt('per-minute') ? Number(opt('per-minute')) : undefined },
  validFor: opt('valid-for') ? Number(opt('valid-for')) : undefined,
  log: (s) => console.error(`${new Date().toISOString()} ${s}`) });
const port = await signer.listen(Number(opt('port', 8791)));
console.error(`pq-account-signer: http://127.0.0.1:${port}  (bearer token in ${tokenFile})`);
console.error(`chain ${conn.chainId}${S.builtin.network ? ` (${S.builtin.network})` : ''}, account ${account}`);
const s = await signer.status().catch((e) => ({ ok: false, why: e.message }));
console.error(s.ok ? `grant usable: ${s.remaining} of ${s.totalAllowance} units remain, at most ${s.maxPerPayment} a payment, to ${s.recipients.join(', ')}` : `grant not usable now: ${s.why}`);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => signer.close().then(() => process.exit(0)));
