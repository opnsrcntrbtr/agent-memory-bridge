# AgentMemoryBridge (`amb`)

Open-source **macOS desktop app**, **CLI (`amb`)**, and **TypeScript library (`@agent-memory-bridge/core`)** that extracts, normalizes, and safely migrates AI assistant memories, instructions, skills, subagents, and MCP server configurations from **Claude** into **Google Antigravity** — and is extensible to **Cursor**, **Windsurf**, and **OpenAI Codex**.

## Demo

<video src="docs/assets/agent-memory-bridge-demo.mp4" controls width="100%"></video>

> Watch the walkthrough ([`docs/assets/agent-memory-bridge-demo.mp4`](docs/assets/agent-memory-bridge-demo.mp4), 624 KB H.264): Ollie's Guided Tour → Scan → Secret-Masked Diff Preview → Atomic Apply to Google Antigravity + OpenAI Codex → Safe LIFO Rollback.

---

## Product Overview

Switching AI coding assistants shouldn't mean losing months of carefully tuned rules, slash commands, custom subagents, MCP integrations, and project memories. **AgentMemoryBridge** normalizes all of your assistant context into a typed **Intermediate Representation (IR v1.0.0)** and emits clean, idiomatic configurations for your target tool without clobbering existing files.

### Supported Sources
- **Claude Code:** Global (`~/.claude/CLAUDE.md`, `~/.claude/{rules,skills,commands,agents}/`, `~/.claude.json` `mcpServers`, auto-memory `~/.claude/projects/*/memory/`) and project-level (`CLAUDE.md` with `@path` import resolution, `CLAUDE.local.md`, `.claude/`, `.mcp.json`).
- **Claude Desktop & Cowork:** `claude_desktop_config.json` (`~/Library/Application Support/Claude/` on macOS, `%APPDATA%\Claude\` on Windows, `~/.config/Claude/` on Linux) and unpacked `.mcpb`/`.dxt` desktop extensions (`Claude Extensions/*/manifest.json`).
- **Claude Web ZIP Exports:** Constant-memory streaming parser for `conversations.json`, `projects.json`, and `memories.json` from Anthropic's data export archives (`Settings > Privacy > Export data`).

### Supported Targets
- **Google Antigravity (Default):**
  - **Global imports** → Single reversible plugin bundle at `~/.gemini/config/plugins/imported-claude/` (`plugin.json`, `rules/`, `skills/`, `agents/`, `mcp_config.json`) that can be toggled on/off or deleted cleanly.
  - **Workspace imports** → Namespaced `.agents/` (`rules/imported-claude-*.md`, `skills/imported-claude-*/SKILL.md`, `agents/imported-claude-*.md`), automatically splitting rules > 22 KB to stay under Antigravity's 24 KB cap, converting `$ARGUMENTS`/`$1` placeholders, mapping subagent tool grants, and normalizing MCP `${VAR}` variables.
- **Multi-Agent Targets:** Bidirectional source & target adapters for **Cursor** (`.cursor/rules/*.mdc`, `.cursor/mcp.json`), **Windsurf** (`.windsurf/rules/*.md`, `.windsurf/workflows/*.md`, `~/.codeium/windsurf/mcp_config.json`), and **OpenAI Codex** (`AGENTS.md`, `.codex/config.toml`, `.codex/skills/`).
- **Persistent Memory Store:** Exports episodic facts to portable `memories.jsonl` + `MEMORY.md` (≤ 200 lines / ≤ 12 KB), `@modelcontextprotocol/server-memory` knowledge graph JSONL (`mcp-graph.jsonl`, auto-wired into `mcp_config.json`), and Mem0 batch JSON (`mem0-export.json`).

### Safety & Privacy Guarantees
- **Non-destructive by default:** `scan` and `plan` (`--dry-run`) never touch target directories.
- **Atomic writes & 3-way hash idempotency:** Re-running skips unchanged files, updates unmodified managed files cleanly, and detects 3-way conflicts (`--on-conflict skip|keep-both|overwrite`).
- **Manifest-backed LIFO rollback:** Every run writes `.agent-memory-bridge/manifests/<run-id>.json` and backs up overwritten files. Rollback verifies file hashes and refuses to overwrite post-migration user edits unless `--force` is passed.
- **2-layer Secret & PII Scrubber:** Regex + context-gated Shannon entropy detector redacts secrets before writing to VCS-tracked `.agents/` paths or sending any text to a remote LLM during `--distill`.

---

## Using the macOS Desktop App

The macOS desktop app (`apps/desktop`) wraps the core engine in a lightweight **Tauri v2** shell with native macOS folder/ZIP pickers (`NSOpenPanel`), TCC readability checks, and **macOS Keychain** storage for BYOK API keys.

### Prerequisites
- **macOS** (Apple Silicon or Intel)
- **Node.js 22+ LTS** (`node -v`)
- **Rust toolchain** (`cargo` / `rustc`) for building the Tauri v2 shell

### Build & Launch from Source

```bash
# 1. Clone and install dependencies
git clone https://github.com/opnsrcntrbtr/agent-memory-bridge.git
cd agent-memory-bridge
npm install

# 2. Build the IR, core library, and CLI
npm run build

# 3. Link the `amb` CLI so the desktop sidecar can spawn `amb sidecar`
npm link -w agent-memory-bridge

# 4a. Launch the desktop app in development mode
npm run tauri dev -w @agent-memory-bridge/desktop

# 4b. Or build a macOS .app / .dmg bundle
npm run tauri build -w @agent-memory-bridge/desktop
```

### Desktop App Walkthrough (5 Tabs)

1. **1. Discovery**
   - Checks macOS **TCC access** for `~/.claude`, `~/Library/Application Support/Claude`, and `~/.gemini/config`. If macOS blocks direct reads, use **Choose Folder** / **Choose ZIP** to grant access via the native macOS picker.
   - Select your **Workspace repository path** (optional), **Claude Web Export ZIP** (optional), **Target** (`Google Antigravity`, `Cursor`, `Windsurf`, or `Codex`), and **Scope** (`Global + Workspace`, `Global Plugin Only`, or `Workspace Only`).
   - Click **Scan Sources** to parse everything into IR without writing any files.

2. **2. Items & Memory**
   - Inspect counts of discovered **Global Rules**, **Projects**, **Skills / Commands**, **Subagents**, **MCP Servers**, and **Episodic Facts**.
   - Choose which **Persistent Memory Store** outputs to generate (`memories.jsonl + MEMORY.md`, `@modelcontextprotocol/server-memory`, and/or `Mem0 Batch JSON`).
   - Click **Preview Plan & Diffs** to generate the dry-run migration plan.

3. **3. Diff & Apply**
   - Review every planned file before writing. Local MCP configs with suspected secret literals are automatically masked in the preview pane.
   - Pick your **Conflict Policy** (`Skip`, `Keep Both`, or `Overwrite (Backup)`), then click **Apply Migration** to write files atomically and record a rollback manifest.
   - *Note for Antigravity MCP variables:* If your migrated MCP servers declare `${VAR}` placeholders, Antigravity loads the `imported-claude` plugin in a disabled state until you fill in those variables on the plugin's page in Antigravity (`customization://imported-claude`) and enable it.

4. **4. Distill & Keys** *(Optional)*
   - Configure LLM-assisted distillation for noisy Claude Web chat exports: choose a local offline provider (**Ollama** / **LM Studio**) or a BYOK cloud provider (**Google Gemini**, **Anthropic Claude**, **OpenAI**), set a **Max USD** cost cap (default `$1.00`), and save your API key securely in the **macOS Keychain**.

5. **5. Rollback History**
   - Lists all migration runs recorded in `~/.agent-memory-bridge/manifests/`.
   - Click **Rollback** on any active run to restore backups and delete created files in LIFO order. If you edited a migrated file after migration, rollback pauses on that file to protect your edits.

### In-App Mascot Tutor (Ollie)
- **9-Step Spotlight Guided Tour:** Launches on first run (and can be re-opened anytime via **Replay Tour** in the sidebar) to walk through TCC permissions, reversible plugin vs `.agents/` isolation, memory exports, secret masking, distillation, and LIFO rollback.
- **Zero-Risk Demo Sandbox:** Click **Try Demo Sandbox** in the sidebar (or in the tour) to practice the complete **Scan → Preview Diffs → Apply → Rollback** flow in memory using anonymized fixtures — real `~/.claude` and `~/.gemini` files remain untouched.
- **State-Reactive Tips & Ask Ollie:** The collapsible bottom-right Ollie dock surfaces live tips (e.g., macOS TCC prompts, legacy SSE `mcp-remote` warnings, 24 KB rule splits, and Antigravity MCP `variables`) and answers questions via an instant offline FAQ or optional local Ollama/BYOK LLM using strictly sanitized app state (never raw file contents or secrets).

---

## CLI Quickstart (`amb`)

```bash
# Discover local Claude Code & Claude Desktop configs
amb scan --workspace /path/to/repo

# Preview masked unified diffs without writing anything
amb plan --workspace /path/to/repo --scope all

# Migrate local Claude configs + export @modelcontextprotocol/server-memory graph
amb migrate --workspace /path/to/repo --export-memory-bank --export-mcp-memory

# Stream a Claude Web export ZIP with local Ollama distillation
amb migrate --archive ~/Downloads/claude-export.zip --distill --provider ollama

# Stream with BYOK Gemini and a strict $0.50 cost cap (resumable via checkpoints)
GEMINI_API_KEY=... amb migrate --archive ~/Downloads/claude-export.zip --distill --provider gemini --max-cost 0.50

# Migrate to another target (Cursor, Windsurf, or Codex)
amb migrate --workspace /path/to/repo --target cursor

# Undo the most recent migration cleanly
amb rollback latest
```

---

## Monorepo Structure

| Package / App | Description |
| :--- | :--- |
| `packages/ir` (`@agent-memory-bridge/ir`) | Browser-safe Zod schemas & TypeScript types for IR v1.0.0 (zero `node:*` imports) |
| `packages/core` (`@agent-memory-bridge/core`) | Parsers, source/target adapters, streaming ZIP reader, `--distill` pipeline, safety & rollback engine |
| `packages/cli` (`agent-memory-bridge` / `amb`) | Node 22+ CLI and NDJSON-RPC stdio sidecar (`amb sidecar`) |
| `apps/desktop` (`@agent-memory-bridge/desktop`) | Tauri v2 + React 19 macOS desktop application |
| `fixtures/` | Anonymized synthetic fixtures for automated tests |

### Verification

```bash
npm run verify   # Runs Biome lint + TypeScript typecheck + Vitest test suite
```
