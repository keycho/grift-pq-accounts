#!/usr/bin/env node
// PQ ACCOUNTS: THE STANDALONE VERIFIER.
//   pq-account-verify --account <address> [--network robinhood-testnet | --rpc <url> --chain <id>] [--from-block <n>] [--json <out>] [--quiet]
// Reads the chain and nothing else: the public keys come from the key registry's events. It starts at the block the
// account's factory was deployed in (recorded for known deployments, asked of the node otherwise); --from-block overrides.
// Re-verifies every ML-DSA-65 signature the account ever accepted with a second implementation, replays the rules, and
// compares the result with the chain. Exit code 0 only if every check passes.
import { writeFileSync } from 'node:fs';
import { connect } from '../src/client.js';
import { audit } from '../src/audit.js';
import { settings, DEFAULT_NETWORK } from '../src/network.js';
import { checkArgs } from '../src/args.js';

const USAGE = `usage: pq-account-verify --account <address> [--network <name> | --rpc <url> --chain <id>] [--from-block <n>] [--json <file>] [--quiet]

Re-verifies an account's whole history from chain data. Sends nothing. Needs no key.
With no --rpc, --chain or --profile it uses the built-in network "${DEFAULT_NETWORK}".
Exit code 0 only if every check passes.`;

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1]; };
let S; try { checkArgs(argv, { value: ['network', 'rpc', 'chain', 'profile', 'account', 'from-block', 'json'], bool: ['quiet'] }); S = settings(argv); } catch (e) { console.error(`pq-account-verify: ${e.message}`); process.exit(2); }
const rpc = S.get('rpc'), chainId = S.get('chainId', 'chain'), account = S.get('account');
if (!rpc || !chainId || !account) { console.error(USAGE); process.exit(2); }
const conn = connect({ rpc, chainId: Number(chainId) });
if (await conn.pub.getChainId() !== Number(chainId)) { console.error('the RPC is not on that chain'); process.exit(2); }
const quiet = argv.includes('--quiet');
let r;
try { r = await audit(conn, account, { fromBlock: opt('from-block') !== undefined ? BigInt(opt('from-block')) : undefined, log: quiet ? () => {} : (s) => console.log(s) }); } catch (e) { console.error(`NOT VERIFIED: ${e.message}`); process.exit(1); }
if (opt('json')) writeFileSync(opt('json'), JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
console.log(`\n${r.ok ? 'VERIFIED' : 'NOT VERIFIED'}: ${r.passed} checks passed, ${r.failed} failed; ${r.transactions.length} transactions, ${r.signaturesVerifiedOffChain ?? 0} ML-DSA-65 signatures re-verified off chain; as of block ${r.asOfBlock} on chain ${r.chainId}`);
for (const n of r.notes || []) console.log(`note: ${n}`);
process.exit(r.ok ? 0 : 1);
