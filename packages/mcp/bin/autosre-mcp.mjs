#!/usr/bin/env node
// AutoSRE MCP stdio forwarder.
// Relays every JSON-RPC message between a stdio MCP host (e.g. Claude Desktop)
// and the remote AutoSRE Streamable HTTP endpoint, adding the API key as a
// Bearer token.
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const DEFAULT_URL = 'https://mcp.autosre.run/mcp';
const KEYS_URL = 'https://app.autosre.run/settings?tab=MCP%20%26%20API%20keys';

const log = (msg) => process.stderr.write(`autosre-mcp: ${msg}\n`);
const fail = (msg) => {
  log(msg);
  process.exit(1);
};

const arg = process.argv[2];
if (arg === '--help' || arg === '-h') {
  process.stdout.write(
    'Usage: autosre-mcp            stdio MCP server that forwards to AutoSRE\n' +
      '\n' +
      'Env:   AUTOSRE_API_KEY        required, from Settings → MCP & API keys\n' +
      `       AUTOSRE_MCP_URL        optional, default ${DEFAULT_URL}\n` +
      '       AUTOSRE_READ_ONLY=1    optional, ask the server for read-only tools\n',
  );
  process.exit(0);
}
if (arg) fail(`unknown argument "${arg}". Run with --help.`);

const key = process.env.AUTOSRE_API_KEY?.trim();
if (!key) {
  fail(
    'AUTOSRE_API_KEY is not set.\n' +
      `  Create an API key in AutoSRE under Settings → MCP & API keys: ${KEYS_URL}\n` +
      '  then set AUTOSRE_API_KEY in this MCP server\'s "env" block in your host config.',
  );
}

let url;
try {
  url = new URL(process.env.AUTOSRE_MCP_URL || DEFAULT_URL);
} catch {
  // Do not echo the value: a URL can carry credentials in userinfo or the query string.
  fail('AUTOSRE_MCP_URL is not a valid URL.');
}
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
  fail('AUTOSRE_MCP_URL must use https:// (plain http:// is allowed only for localhost) so the API key is never sent unencrypted.');
}

const headers = { Authorization: `Bearer ${key}` };
if (process.env.AUTOSRE_READ_ONLY === '1') headers['X-AutoSRE-Mode'] = 'read';

const remote = new StreamableHTTPClientTransport(url, { requestInit: { headers } });
const stdio = new StdioServerTransport();

// Turn transport failures into a message the host can show. Never echo the key.
function describe(err) {
  const text = String(err?.message ?? err).replaceAll(key, '[REDACTED]');
  if (/\b401\b|unauthori[sz]ed/i.test(text)) return `AutoSRE rejected the API key (401). Check AUTOSRE_API_KEY or create a new key: ${KEYS_URL}`;
  if (/\b402\b/.test(text)) return 'AutoSRE needs an active plan for MCP access (402). The Free plan counts; choose one in the AutoSRE web app.';
  if (/\b403\b/.test(text)) return 'This API key is not allowed to do that (403). Write tools need a write key, which only workspace Admins can create.';
  return `Could not reach AutoSRE at ${url.origin}: ${text}`;
}

// The host's initialize request fixes the protocol version; the HTTP transport
// must send it as a header on every later request.
const pendingInit = new Set();

stdio.onmessage = async (msg) => {
  if (msg.method === 'initialize' && msg.id !== undefined) pendingInit.add(msg.id);
  try {
    await remote.send(msg);
  } catch (err) {
    // The transport already reported this through remote.onerror (logged below).
    if (msg.method === 'initialize') pendingInit.delete(msg.id);
    // A request with no reply would hang the host, so answer it with an error.
    if (msg.method && msg.id !== undefined) {
      await stdio.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: describe(err) } });
    }
  }
};

remote.onmessage = async (msg) => {
  if (msg.id !== undefined && pendingInit.delete(msg.id) && msg.result?.protocolVersion) {
    remote.setProtocolVersion(msg.result.protocolVersion);
  }
  await stdio.send(msg);
};

remote.onerror = (err) => log(describe(err));
stdio.onerror = (err) => log(`stdio error: ${err?.message ?? err}`);

// The host closing stdin ends the session.
stdio.onclose = async () => {
  await remote.close().catch(() => {});
  process.exit(0);
};

await remote.start();
await stdio.start();
