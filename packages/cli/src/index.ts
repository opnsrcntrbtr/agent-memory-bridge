#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  type ConflictPolicy,
  type ProviderConfig,
  applyPlan,
  createDefaultRegistry,
  createDistillProvider,
  distillConversations,
  generateUnifiedDiff,
  planAntigravityMigration,
  rollbackRun,
  scanAllSources,
  scanClaudeWebExport,
  sha256,
} from "@agent-memory-bridge/core";
import { runSidecarServer } from "./sidecar.js";

const VERSION = "0.1.0";

const HELP_TEXT = `agent-memory-bridge (amb) v${VERSION}

Usage:
  amb <command> [options]

Commands:
  scan       Discover Claude Code, Desktop/Cowork, and Web ZIP sources
  plan       Preview IR normalization and masked unified diffs (--dry-run)
  migrate    Apply migration to Antigravity or another target (--target)
  rollback   Undo a previous migration run by run-id or 'latest'
  sidecar    Start NDJSON-RPC stdio server for the Tauri v2 desktop app

Options:
  --home <dir>            Override home directory (default: $HOME)
  --workspace <dir>       Workspace root to scan/target (default: cwd)
  --archive <zip>         Path to Claude Web data export ZIP or folder
  --target <id>           antigravity | cursor | windsurf | codex (default: antigravity)
  --scope <mode>          global | workspace | all (default: all)
  --plugin-name <name>    Target Antigravity plugin name (default: imported-claude)
  --on-conflict <policy>  skip | overwrite | keep-both (default: skip)
  --bridge-sse            Wrap legacy SSE MCP servers with 'npx -y mcp-remote'
  --distill               Run optional LLM distillation on Web ZIP conversations
  --provider <name>       ollama | lmstudio | openai | gemini | anthropic (default: ollama)
  --model <name>          Override distillation model
  --base-url <url>        Override OpenAI-compatible base URL
  --max-cost <usd>        Hard cost cap for cloud distillation (default: 1.00)
  --export-memory-bank    Write ~/.agent-memory-bridge/memory/{memories.jsonl,MEMORY.md}
  --export-mcp-memory     Export mcp-graph.jsonl & wire @modelcontextprotocol/server-memory
  --export-mem0           Write mem0-export.json batch payload
  --dry-run               Preview migration without writing files
  --yes                   Apply without interactive prompt
  --force                 Force rollback even if user edited migrated files
  --json                  Output JSON (for scan)
  -h, --help              Show this help message
  -v, --version           Show version
`;

interface ParsedArgs {
  command?: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === "-h" || arg === "--help") {
      flags.help = true;
    } else if (arg === "-v" || arg === "--version") {
      flags.version = true;
    } else if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }

  return { command: positional[0], positional: positional.slice(1), flags };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

async function readFileOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));

  if (parsed.flags.help || !parsed.command) {
    process.stdout.write(HELP_TEXT);
    return;
  }
  if (parsed.flags.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  if (parsed.command === "sidecar") {
    await runSidecarServer();
    return;
  }

  const homeDir = getStringFlag(parsed.flags, "home")
    ? resolve(getStringFlag(parsed.flags, "home") as string)
    : homedir();
  const workspaceRoot = getStringFlag(parsed.flags, "workspace")
    ? resolve(getStringFlag(parsed.flags, "workspace") as string)
    : process.cwd();
  const archiveFlag = getStringFlag(parsed.flags, "archive");
  const archivePath = archiveFlag ? resolve(archiveFlag) : undefined;
  const targetId = getStringFlag(parsed.flags, "target") ?? "antigravity";
  const scopeRaw = getStringFlag(parsed.flags, "scope") ?? "all";
  const scope =
    scopeRaw === "global" || scopeRaw === "workspace" || scopeRaw === "all" ? scopeRaw : "all";
  const pluginName = getStringFlag(parsed.flags, "plugin-name") ?? "imported-claude";
  const bridgeLegacySse = Boolean(parsed.flags["bridge-sse"]);
  const stateDir = join(homeDir, ".agent-memory-bridge");

  switch (parsed.command) {
    case "scan": {
      const bundle = await scanAllSources({
        homeDir,
        workspaceRoot,
        archivePath,
      });
      if (parsed.flags.json) {
        process.stdout.write(`${JSON.stringify(bundle, null, 2)}\n`);
        return;
      }
      const c = bundle.stats.countsByType;
      process.stdout.write(
        `${[
          `Sources scanned: ${bundle.sourcesScanned.length}`,
          `  Global preferences : ${c.globalPreferences}`,
          `  Project contexts   : ${c.projectContexts}`,
          `  Skills / commands  : ${c.skillsAndWorkflows}`,
          `  Subagents          : ${c.subagents}`,
          `  MCP servers        : ${c.mcpServers}`,
          `  Episodic facts     : ${c.episodicFacts}`,
          `  Unconvertible      : ${c.unconvertibleItems}`,
          `  Warnings           : ${bundle.warnings.length}`,
        ].join("\n")}\n`,
      );
      return;
    }

    case "plan":
    case "migrate": {
      const dryRun = parsed.command === "plan" || Boolean(parsed.flags["dry-run"]);
      const onConflictRaw = getStringFlag(parsed.flags, "on-conflict") ?? "skip";
      const onConflict: ConflictPolicy =
        onConflictRaw === "overwrite" || onConflictRaw === "keep-both" ? onConflictRaw : "skip";

      const bundle = await scanAllSources({
        homeDir,
        workspaceRoot,
        archivePath,
      });

      if (parsed.flags.distill && archivePath) {
        const providerName = (getStringFlag(parsed.flags, "provider") ??
          "ollama") as ProviderConfig["provider"];
        const provider = createDistillProvider({
          provider: providerName,
          model: getStringFlag(parsed.flags, "model"),
          baseUrl: getStringFlag(parsed.flags, "base-url"),
        });
        const maxCostRaw = getStringFlag(parsed.flags, "max-cost");
        const maxCostUsd = maxCostRaw ? Number(maxCostRaw) : undefined;
        const webScan = await scanClaudeWebExport(archivePath);
        const distillRes = await distillConversations(webScan.conversations, {
          provider,
          stateDir,
          archiveHash: sha256(archivePath),
          maxCostUsd,
        });
        bundle.globalPreferences.push(...distillRes.preferences);
        bundle.episodicFacts.push(...distillRes.facts);
        process.stdout.write(
          `Distilled ${distillRes.completedBatches}/${distillRes.totalBatches} batch(es), ` +
            `${distillRes.tokensUsed} tokens (~$${distillRes.estimatedCostUsd}).\n`,
        );
      }

      let plan: Awaited<ReturnType<typeof planAntigravityMigration>>;
      if (targetId === "antigravity") {
        plan = await planAntigravityMigration(bundle, {
          scope,
          homeDir,
          workspaceRoot,
          pluginName,
          bridgeLegacySse,
          exportMemoryBank: Boolean(parsed.flags["export-memory-bank"]),
          exportMcpMemory: Boolean(parsed.flags["export-mcp-memory"]),
          exportMem0: Boolean(parsed.flags["export-mem0"]),
        });
      } else {
        const targetAdapter = createDefaultRegistry().getTarget(targetId);
        if (!targetAdapter) {
          throw new Error(`Unknown target adapter: ${targetId}`);
        }
        plan = await targetAdapter.plan(bundle, {
          targetRoot: workspaceRoot,
          namespacePrefix: `${pluginName}-`,
          isVcsTracked: true,
        });
      }

      for (const op of plan.operations) {
        const before = await readFileOrNull(op.targetPath);
        const patch = generateUnifiedDiff(op.targetPath, before, op.content, {
          maskSecrets: true,
        });
        process.stdout.write(`${patch}\n`);
      }

      if (dryRun) {
        process.stdout.write(
          `Dry run complete: ${plan.operations.length} file(s) planned, 0 written.\n`,
        );
        return;
      }

      const result = await applyPlan(plan, {
        stateDir,
        dryRun: false,
        onConflict,
      });
      process.stdout.write(
        `Applied run ${result.runId} (${result.outcomes.length} file(s)).\n` +
          `Manifest: ${result.manifestPath ?? "none"}\n` +
          `Undo with: amb rollback ${result.runId}\n`,
      );

      if (targetId === "antigravity") {
        const vars = bundle.mcpServers.flatMap((m) => m.variables);
        if (vars.length > 0) {
          process.stdout.write(
            `\nNote: Plugin '${pluginName}' declares ${vars.length} MCP variable(s) (${vars.map((v) => v.name).join(", ")}).\n` +
              `Fill them in on customization://${pluginName} and enable the plugin in Antigravity.\n`,
          );
        }
      }
      return;
    }

    case "rollback": {
      const target = parsed.positional[0] ?? "latest";
      const result = await rollbackRun(stateDir, target, {
        force: Boolean(parsed.flags.force),
      });
      process.stdout.write(
        `Rolled back ${result.runId} (${result.items.length} item(s), abortedOnUserEdit=${result.abortedOnUserEdit}).\n`,
      );
      return;
    }

    default: {
      process.stderr.write(`Unknown command: ${parsed.command}\n\n${HELP_TEXT}`);
      process.exitCode = 1;
    }
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
});
