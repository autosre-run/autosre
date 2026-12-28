# AutoSRE

AutoSRE finds the root cause of production errors, reproduces them in a sandbox and proposes a verified fix as a draft pull request.
This repo has the setup for the AutoSRE MCP server, plus six free SRE skills that work without an account.

- **MCP server URL:** `https://mcp.autosre.run/mcp` (Streamable HTTP)
- **Docs:** <https://autosre.run/docs/mcp>
- **Claude directory:** <https://claude.ai/directory/autosre>

## Authentication

- **Claude** (claude.ai, Claude Desktop, Claude Code): sign in with OAuth. No API key needed.
- **Other clients:** create an API key in the AutoSRE app under [Settings → MCP & API keys](https://app.autosre.run/settings?tab=MCP%20%26%20API%20keys) and send it as `Authorization: Bearer asr_live_...`.

Any workspace member can connect with read access. Write access needs the workspace Admin role. Keep keys out of committed files.

## Tools

| Tool | Access | What it does |
|---|---|---|
| `autosre_overview` | Read | Workspace summary: incidents by status and severity, errors in the last 24 hours, and the next setup step |
| `list_deploys` | Read | Recent deploys, newest first, with verdict and number of suspected incidents |
| `deploy_health` | Read | One deploy: its verdict and the reason, watch window, commits, and the incidents it may have caused |
| `incident_suspect_deploy` | Read | The deploy that most likely introduced an incident, the evidence, and whether a revert PR is possible |
| `open_revert_pr` | Write, Admin | Opens a pull request that undoes a deploy, or one commit of it. Shows a preview unless `confirm: true`. Never merges |

## Install

### Claude

Open the [directory listing](https://claude.ai/directory/autosre) and connect. Or add it by hand on claude.ai: **Customize → Connectors → Add custom connector**, paste `https://mcp.autosre.run/mcp`, then sign in.

### Claude Code

```bash
claude mcp add --transport http autosre https://mcp.autosre.run/mcp
```

Then run `/mcp` in Claude Code to sign in. To use an API key instead, add `--header "Authorization: Bearer $AUTOSRE_API_KEY"`.

To install the skills together with the server (API key in `AUTOSRE_API_KEY`):

```text
/plugin marketplace add autosre-run/autosre
/plugin install autosre@autosre
```

### Cursor

`.cursor/mcp.json` in your project, or `~/.cursor/mcp.json` for all projects, with `AUTOSRE_API_KEY` set in your environment:

```json
{
  "mcpServers": {
    "autosre": {
      "url": "https://mcp.autosre.run/mcp",
      "headers": { "Authorization": "Bearer ${env:AUTOSRE_API_KEY}" }
    }
  }
}
```

### VS Code

`.vscode/mcp.json`. VS Code asks for the key and stores it securely:

```json
{
  "inputs": [
    { "type": "promptString", "id": "autosre-key", "description": "AutoSRE API key", "password": true }
  ],
  "servers": {
    "autosre": {
      "type": "http",
      "url": "https://mcp.autosre.run/mcp",
      "headers": { "Authorization": "Bearer ${input:autosre-key}" }
    }
  }
}
```

### Codex

`~/.codex/config.toml`:

```toml
[mcp_servers.autosre]
url = "https://mcp.autosre.run/mcp"
bearer_token_env_var = "AUTOSRE_API_KEY"
```

### Clients that only support stdio

Run `npx -y @autosre/mcp` with `AUTOSRE_API_KEY` in the server's `env` block. See the [forwarder README](packages/mcp/README.md).

## Free SRE skills

[Agent Skills](https://agentskills.io) that use your local tools (`git`, `gh`, `kubectl`, cloud CLIs) or whatever you paste. They use the AutoSRE MCP server when it is connected.

| Skill | Use it for |
|---|---|
| [`autosre-pr-reliability-review`](skills/autosre-pr-reliability-review/SKILL.md) | "Is this PR safe to ship?" |
| [`autosre-ci-triage`](skills/autosre-ci-triage/SKILL.md) | Red CI and flaky tests |
| [`autosre-k8s-triage`](skills/autosre-k8s-triage/SKILL.md) | CrashLoopBackOff, OOMKilled, Pending, ImagePullBackOff |
| [`autosre-log-query`](skills/autosre-log-query/SKILL.md) | Log queries for CloudWatch, Datadog, Loki, Elastic, Splunk and more |
| [`autosre-incident-commander`](skills/autosre-incident-commander/SKILL.md) | Running a live incident |
| [`autosre-postmortem`](skills/autosre-postmortem/SKILL.md) | Blameless postmortems |

They start read-only and ask before any command that changes something. For other agents, copy the folders in `skills/` to `.agents/skills/` in your project.

## Development

```bash
node scripts/validate-skills.mjs
cd packages/mcp && npm ci && npm test
```

## License

[Apache-2.0](LICENSE)
