// End-to-end check: host (stdio) → forwarder → fake Streamable HTTP server.
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/autosre-mcp.mjs', import.meta.url));
const KEY = 'test-key-123';

function startFakeServer() {
  const seen = [];
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end();
    if (req.headers.authorization !== `Bearer ${KEY}`) return res.writeHead(401).end('unauthorized');
    let body = '';
    for await (const chunk of req) body += chunk;
    const msg = JSON.parse(body);
    seen.push({ method: msg.method, headers: req.headers });
    if (msg.id === undefined) return res.writeHead(202).end(); // notification
    const reply = (result) =>
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    if (msg.method === 'initialize') {
      return reply({ protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '0' } });
    }
    if (msg.method === 'tools/list') return reply({ tools: [{ name: 'autosre_overview', inputSchema: { type: 'object' } }] });
    if (msg.method === 'tools/call') return reply({ content: [{ type: 'text', text: `called ${msg.params.name}` }] });
    reply({});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, port: server.address().port })));
}

// Spawn the forwarder; send() writes one JSON-RPC line, next() resolves the next stdout message.
function runForwarder(env, args = []) {
  const child = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, AUTOSRE_READ_ONLY: '', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const queue = [];
  const waiters = [];
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      waiters.length ? waiters.shift()(msg) : queue.push(msg);
    }
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return {
    send: (msg) => child.stdin.write(JSON.stringify(msg) + '\n'),
    next: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => waiters.push(r))),
    end: () => child.stdin.end(),
    exited,
    stderr: () => stderr,
  };
}

const INIT = {
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test-host', version: '1' } },
};

test('forwards requests with bearer key, session and protocol headers', async () => {
  const { server, seen, port } = await startFakeServer();
  const fwd = runForwarder({ AUTOSRE_API_KEY: KEY, AUTOSRE_MCP_URL: `http://127.0.0.1:${port}/mcp` });
  try {
    fwd.send(INIT);
    const init = await fwd.next();
    assert.equal(init.id, 1);
    assert.equal(init.result.serverInfo.name, 'fake');

    fwd.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    fwd.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const list = await fwd.next();
    assert.equal(list.result.tools[0].name, 'autosre_overview');

    fwd.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'autosre_overview', arguments: {} } });
    const call = await fwd.next();
    assert.equal(call.result.content[0].text, 'called autosre_overview');

    const after = seen.find((s) => s.method === 'tools/list').headers;
    assert.equal(after['mcp-session-id'], 'sess-1');
    assert.equal(after['mcp-protocol-version'], '2025-11-25');
    assert.ok(seen.every((s) => s.headers.authorization === `Bearer ${KEY}`));
    assert.ok(seen.every((s) => s.headers['x-autosre-mode'] === undefined), 'no read-only header unless asked');

    fwd.end();
    assert.equal(await fwd.exited, 0);
    assert.ok(!fwd.stderr().includes(KEY), 'key must never be logged');
  } finally {
    server.close();
  }
});

test('answers with a clear JSON-RPC error when the key is rejected', async () => {
  const { server, port } = await startFakeServer();
  const fwd = runForwarder({ AUTOSRE_API_KEY: 'wrong-key', AUTOSRE_MCP_URL: `http://127.0.0.1:${port}/mcp` });
  try {
    fwd.send(INIT);
    const res = await fwd.next();
    assert.equal(res.id, 1);
    assert.match(res.error.message, /rejected the API key \(401\)/);
    assert.match(res.error.message, /Settings|settings\?tab=MCP/);
    fwd.end();
    await fwd.exited;
    const logged = fwd.stderr().match(/rejected the API key/g) ?? [];
    assert.equal(logged.length, 1, 'error is logged exactly once');
    assert.ok(!fwd.stderr().includes('wrong-key'), 'key must never be logged');
  } finally {
    server.close();
  }
});

test('AUTOSRE_READ_ONLY=1 sends X-AutoSRE-Mode: read on every request', async () => {
  const { server, seen, port } = await startFakeServer();
  const fwd = runForwarder({ AUTOSRE_API_KEY: KEY, AUTOSRE_MCP_URL: `http://127.0.0.1:${port}/mcp`, AUTOSRE_READ_ONLY: '1' });
  try {
    fwd.send(INIT);
    await fwd.next();
    fwd.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    await fwd.next();
    assert.ok(seen.length >= 2);
    assert.ok(seen.every((s) => s.headers['x-autosre-mode'] === 'read'));
    fwd.end();
    await fwd.exited;
  } finally {
    server.close();
  }
});

test('refuses plain http:// for non-localhost hosts', async () => {
  const fwd = runForwarder({ AUTOSRE_API_KEY: KEY, AUTOSRE_MCP_URL: 'http://mcp.example.com/mcp' });
  assert.equal(await fwd.exited, 1);
  assert.match(fwd.stderr(), /must use https:\/\//);
});

test('does not echo an invalid AUTOSRE_MCP_URL', async () => {
  const fwd = runForwarder({ AUTOSRE_API_KEY: KEY, AUTOSRE_MCP_URL: 'not a url secret-token-xyz' });
  assert.equal(await fwd.exited, 1);
  assert.match(fwd.stderr(), /AUTOSRE_MCP_URL is not a valid URL/);
  assert.ok(!fwd.stderr().includes('secret-token-xyz'));
});

test('unknown arguments are rejected', async () => {
  const fwd = runForwarder({ AUTOSRE_API_KEY: KEY }, ['init']);
  assert.equal(await fwd.exited, 1);
  assert.match(fwd.stderr(), /unknown argument "init"/);
});

test('exits 1 with guidance when AUTOSRE_API_KEY is missing', async () => {
  const fwd = runForwarder({ AUTOSRE_API_KEY: '' });
  assert.equal(await fwd.exited, 1);
  assert.match(fwd.stderr(), /AUTOSRE_API_KEY is not set/);
  assert.match(fwd.stderr(), /Settings → MCP & API keys/);
});
