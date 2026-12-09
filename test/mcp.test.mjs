import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createSigner } from '../src/signer.js';
import { tmp, BIN, run } from './helpers.mjs';
import { fakeConn, ACCOUNT, GRANT_ID, SHOP, STRANGER } from './fakechain.mjs';

async function withAdapter(env, f) {
  const { conn, key } = fakeConn();
  const token = 'm'.repeat(64);
  const signer = createSigner({ conn, key, account: ACCOUNT, grantId: GRANT_ID, token });
  const port = await signer.listen(0);
  const tokenFile = join(tmp(), 'signer.token'); writeFileSync(tokenFile, token + '\n', { mode: 0o600 });
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN('pq-account-mcp')], env: { PATH: process.env.PATH, PQ_SIGNER_URL: `http://127.0.0.1:${port}`, PQ_SIGNER_TOKEN_FILE: tokenFile, ...env }, stderr: 'ignore' }));
  const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { isError: !!r.isError, ...JSON.parse(r.content[0].text) }; };
  try { await f({ client, call, token }); } finally { await client.close(); await signer.close(); }
}

test('the MCP adapter exposes exactly pq_account_status and pq_pay', async () => {
  await withAdapter({}, async ({ client, call, token }) => {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), ['pq_account_status', 'pq_pay']);
    const st = await call('pq_account_status');
    assert.equal(st.isError, false); assert.equal(st.ok, true); assert.deepEqual(st.recipients, [SHOP]);
    const paid = await call('pq_pay', { to: SHOP, amount: '1000' });
    assert.equal(paid.isError, false); assert.equal(paid.signed, true);
    assert.ok(!JSON.stringify([st, paid]).includes(token), 'the agent never sees the signer token');
    const refused = await call('pq_pay', { to: STRANGER, amount: '1' });
    assert.equal(refused.isError, true);
    // there is no owner tool to call
    const owner = await client.callTool({ name: 'pq_grant', arguments: {} }).then((r) => !!r.isError, () => true);
    assert.equal(owner, true);
    // malformed input never reaches the signer
    const bad = await client.callTool({ name: 'pq_pay', arguments: { to: 'someone', amount: '1.5' } }).then((r) => !!r.isError, () => true);
    assert.equal(bad, true);
  });
});

test('PQ_MCP_READ_ONLY=1 exposes the status tool only', async () => {
  await withAdapter({ PQ_MCP_READ_ONLY: '1' }, async ({ client }) => {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ['pq_account_status']);
  });
});

test('the adapter refuses a signer URL that is not this machine, and a missing token file setting', () => {
  const far = run('pq-account-mcp', [], { env: { PQ_SIGNER_URL: 'http://example.com:8791', PQ_SIGNER_TOKEN_FILE: '/nonexistent' } });
  assert.notEqual(far.status, 0); assert.match(far.stderr, /loopback/);
  const none = run('pq-account-mcp', [], { env: { PQ_SIGNER_URL: '', PQ_SIGNER_TOKEN_FILE: '' } });
  assert.notEqual(none.status, 0); assert.match(none.stderr, /PQ_SIGNER_TOKEN_FILE is not set/);
});
