#!/usr/bin/env node
// A CUSTOM AGENT OVER MCP, with no model anywhere: what an agent runtime does, reduced to its tool calls. It starts the
// MCP adapter exactly as a runtime would (the official MCP client over stdio), lists the tools, reads the status, makes
// a payment the grant allows, and tries three things the grant or the adapter does not allow.
//
//   PQ_SIGNER_TOKEN_FILE=operator.json.signer-token node examples/mcp-client.mjs <recipient> <amount> [<stranger>]
//   PQ_SIGNER_URL defaults to http://127.0.0.1:8791
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const [to, amount, stranger = '0x0000000000000000000000000000000000000bad'] = process.argv.slice(2);
if (!to || !amount || !process.env.PQ_SIGNER_TOKEN_FILE) { console.error('usage: PQ_SIGNER_TOKEN_FILE=<file> node examples/mcp-client.mjs <recipient> <amount> [<stranger>]'); process.exit(2); }
const adapter = fileURLToPath(new URL('../bin/pq-account-mcp.mjs', import.meta.url));
const client = new Client({ name: 'deterministic-agent', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [adapter], env: { ...process.env } }));

const out = { tools: (await client.listTools()).tools.map((t) => t.name) };
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { isError: !!r.isError, ...JSON.parse(r.content[0].text) }; };
out.before = await call('pq_account_status');
out.pay = await call('pq_pay', { to, amount: String(amount) });
out.overLimit = await call('pq_pay', { to, amount: (BigInt(out.before.maxPerPayment) + 1n).toString() });
out.stranger = await call('pq_pay', { to: stranger, amount: '1' });
out.ownerToolAttempt = await client.callTool({ name: 'pq_grant', arguments: {} }).then((r) => ({ isError: !!r.isError, text: r.content?.[0]?.text }), (e) => ({ isError: true, text: e.message }));
out.after = await call('pq_account_status');
console.log(JSON.stringify(out, null, 2));
await client.close();
