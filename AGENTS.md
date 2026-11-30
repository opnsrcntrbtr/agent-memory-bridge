# AgentMemoryBridge — Project Canon

## Overview
Open-source macOS desktop app, CLI (`amb`), and TypeScript library (`@agent-memory-bridge/core`) that extracts, normalizes, and migrates AI assistant memories, instructions, skills, subagents, and MCP configs from Claude (Code, Web ZIP exports, Desktop/Cowork) into **Google Antigravity**, extensible to Cursor, Windsurf, and OpenAI Codex.

## Tech Stack
- **Monorepo:** npm workspaces (`packages/*`) + TypeScript 5.7+ (`strict: true`, `noUncheckedIndexedAccess: true`, ESM `NodeNext`).
- **Runtime:** Node.js 22+ LTS (zero Bun-only APIs in `packages/ir`, `packages/core`, or `packages/cli` so `npx agent-memory-bridge` works everywhere; `bun build --compile` is used only in release CI for the Homebrew binary and Tauri v2 sidecar).
- **Schemas:** Zod (`@agent-memory-bridge/ir` is browser-safe with **zero `node:*` imports**).
- **Tooling:** Biome (lint + format), Vitest (tests).
- **Desktop (Phase 3):** Tauri v2 (thin Rust shell for `NSOpenPanel`, TCC checks, macOS Keychain, and NDJSON-RPC sidecar bridge) + React 19 + Vite.

## Architecture & Target Defaults
- **Intermediate Representation (IR v1.0.0):** Defined in `packages/ir` (`MigrationBundle`, `GlobalPreference`, `ProjectContext`, `SkillOrWorkflow`, `SubagentDefinition`, `McpServerConfig`, `EpisodicFact`, `Provenance`).
- **Global Antigravity Target Default:** Single reversible plugin bundle at `~/.gemini/config/plugins/imported-claude/`.
- **Workspace Antigravity Target Default:** Namespaced `.agents/` (`rules/imported-claude-*.md`, `skills/imported-claude-*/SKILL.md`, `agents/imported-claude-*.md`).
- **Safety:** Atomic writes, 3-way hash idempotency, manifest-backed LIFO rollback that refuses to clobber post-migration user edits, and 2-layer regex + context-gated Shannon entropy secret/PII scrubbing.

## Verification
Run the full gate before claiming any change is done:
```bash
npm run verify
```
(`npm run lint && npm run typecheck && npm run test`)
