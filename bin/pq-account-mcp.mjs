#!/usr/bin/env node
// PQ ACCOUNTS OVER MCP: an adapter for agent runtimes that speak the Model Context Protocol (stdio). docs/AGENTS.md.
//
// This process holds NO key. It forwards two tools to the operator's signer (pq-account-signer), which holds the
// operator key and enforces its limits, under the account, which enforces the grant:
//   pq_account_status   read-only: what the grant allows now and what is left
//   pq_pay              a worker action: pay `amount` units to `to`
// There is no owner tool and no recovery tool, here or in the signer: an agent that is given this server cannot grant,
// revoke, withdraw, rotate or recover, whatever it is told.
//   PQ_SIGNER_URL          default http://127.0.0.1:8791 (a loopback address; anything else is refused)
//   PQ_SIGNER_TOKEN_FILE   the signer's bearer token file (required)
//   PQ_MCP_READ_ONLY=1     expose pq_account_status only
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const USAGE = `usage: PQ_SIGNER_TOKEN_FILE=<file> [PQ_SIGNER_URL=http://127.0.0.1:8791] [PQ_MCP_READ_ONLY=1] pq-account-mcp

A Model Context Protocol server over stdio. It holds no key: it forwards two tools to a running pq-account-signer.
  pq_account_status   read-only: what the grant allows now and what is left
  pq_pay              pay under the grant: { "to": address, "amount": "units" }
The network is the signer's: this adapter talks to the signer only, on a loopback address.`;
if (process.argv.includes('--help') || process.argv.includes('-h')) { console.log(USAGE); process.exit(0); }
if (process.argv.length > 2) { console.error(`pq-account-mcp: takes no arguments (it is configured by environment variables)\n\n${USAGE}`); process.exit(1); }

const URL_ = (process.env.PQ_SIGNER_URL || 'http://127.0.0.1:8791').replace(/\/+$/, '');
// the bearer token goes to this URL and nowhere else, so it must be this machine
let host; try { host = new URL(URL_).hostname; } catch { console.error(`pq-account-mcp: PQ_SIGNER_URL is not a URL`); process.exit(1); }
if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) { console.error('pq-account-mcp: PQ_SIGNER_URL must be a loopback address (127.0.0.1, localhost or [::1]); the signer listens nowhere else'); process.exit(1); }
if (!process.env.PQ_SIGNER_TOKEN_FILE) { console.error(`pq-account-mcp: PQ_SIGNER_TOKEN_FILE is not set\n\n${USAGE}`); process.exit(1); }
const token = () => readFileSync(process.env.PQ_SIGNER_TOKEN_FILE, 'utf8').trim();
async function call(path, body) {
  const r = await fetch(URL_ + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
// a signer that is not running, or a token file that cannot be read, is an answer for the agent, not a crash
const safe = (f) => async (args) => { try { return await f(args); } catch (e) { return text({ error: 'signer-unreachable', detail: e.cause?.code || e.message }, true); } };
const text = (o, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(o, null, 2) }], isError });

const server = new McpServer({ name: 'grift-pq-account', version: '0.1.0' });
server.registerTool('pq_account_status', {
  title: 'Payment authority: status',
  description: 'Read-only. What this agent may pay from its post-quantum account grant right now: the token, the allowed recipients, the most per payment, how much of the total allowance is left, and when the grant ends. Amounts are integers of the token\'s smallest unit.',
  inputSchema: {}, annotations: { readOnlyHint: true },
}, safe(async () => { const r = await call('/v1/status'); return text(r.body, r.status !== 200); }));
if (process.env.PQ_MCP_READ_ONLY !== '1') {
  server.registerTool('pq_pay', {
    title: 'Pay under the grant',
    description: 'Send a token payment from the account under this agent\'s grant. Only the grant\'s token, only to the grant\'s recipients, within the per-payment limit and the remaining allowance; anything else is refused. `amount` is an integer of the token\'s smallest unit, as a string. Returns the transaction hash when the signer relays, or a signed authorization to hand to a relayer.',
    inputSchema: { to: z.string().regex(/^0x[0-9a-fA-F]{40}$/).describe('recipient address'), amount: z.string().regex(/^[0-9]+$/).describe('token units, integer') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, safe(async ({ to, amount }) => { const r = await call('/v1/pay', { to, amount }); return text(r.body, r.status !== 200); }));
}
await server.connect(new StdioServerTransport());
