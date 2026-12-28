# @autosre/mcp

AutoSRE MCP server for hosts that only speak stdio, such as Claude Desktop with an API key. It relays every JSON-RPC message to `https://mcp.autosre.run/mcp` with `Authorization: Bearer $AUTOSRE_API_KEY`.

Hosts that support remote HTTP servers (Claude Code, Cursor, VS Code, Codex, Gemini CLI) should connect to the remote URL directly instead. See the [root README](../../README.md).

## Requirements

- Node.js 20 or later.
- An AutoSRE workspace on an active plan (the Free plan counts).
- An API key from **Settings → MCP & API keys** (https://app.autosre.run/settings?tab=MCP%20%26%20API%20keys). Members can create read keys; write keys need the Admin role.

## Run it

From a clone of this repo:

```bash
cd packages/mcp
npm ci
AUTOSRE_API_KEY=<your key> node bin/autosre-mcp.mjs     # waits for MCP JSON-RPC on stdin
```

Without a key it exits with code 1 and tells you where to create one:

```text
$ node bin/autosre-mcp.mjs
autosre-mcp: AUTOSRE_API_KEY is not set.
  Create an API key in AutoSRE under Settings → MCP & API keys: https://app.autosre.run/settings?tab=MCP%20%26%20API%20keys
  then set AUTOSRE_API_KEY in this MCP server's "env" block in your host config.
```

### Claude Desktop (`claude_desktop_config.json`)

Run the npm package:

```json
{
  "mcpServers": {
    "autosre": {
      "command": "npx",
      "args": ["-y", "@autosre/mcp"],
      "env": { "AUTOSRE_API_KEY": "<your key: never commit this file>" }
    }
  }
}
```

> **Never commit this file.** `claude_desktop_config.json` holds your API key in plain text. Keep it in your user profile only, never in a repo, dotfiles backup or shared drive. If it leaks, revoke the key in Settings → MCP & API keys.

To test from a local clone, use `"command": "node"` and set `args` to the absolute path of `packages/mcp/bin/autosre-mcp.mjs` after running `npm ci` in `packages/mcp`.

## Environment

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `AUTOSRE_API_KEY` | yes | — | Sent as `Authorization: Bearer <key>` |
| `AUTOSRE_MCP_URL` | no | `https://mcp.autosre.run/mcp` | Remote endpoint. Must be `https://`; `http://` is allowed only for `localhost` testing |
| `AUTOSRE_READ_ONLY` | no | unset | `1` sends `X-AutoSRE-Mode: read` so the server lists read tools only |

## How it works

`bin/autosre-mcp.mjs` connects the official MCP SDK's `StdioServerTransport` to its `StreamableHTTPClientTransport` (both pinned to `2.5.0`):
- Every message from the host goes to the remote endpoint, and every remote message goes back to the host.
- The protocol version from the `initialize` response is passed on to the HTTP transport.
- If the remote cannot be reached, the forwarder answers the pending request with a JSON-RPC error (401, 402 and 403 get specific messages), so the host never hangs.
- The key is never logged.
