import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { type MigrationBundle, MigrationBundleSchema } from "@agent-memory-bridge/ir";
import { ClaudeCodeSourceAdapter } from "../adapters/sources/claude-code/index.js";
import { ClaudeDesktopSourceAdapter } from "../adapters/sources/claude-desktop/index.js";
import { ClaudeWebZipSourceAdapter } from "../adapters/sources/claude-web-zip/index.js";
import { AntigravityPluginTargetAdapter } from "../adapters/targets/antigravity-plugin/index.js";
import { AntigravityWorkspaceTargetAdapter } from "../adapters/targets/antigravity-workspace/index.js";
import {
  buildMcpMemoryServerEntry,
  exportMcpMemoryGraphJsonl,
} from "../adapters/targets/memory-store/mcp-server-memory.js";
import { exportMem0BatchJson } from "../adapters/targets/memory-store/mem0-exporter.js";
import { buildMemoryBankOps } from "../adapters/targets/memory-store/memory-bank.js";
import type { MigrationPlan, PlannedFileOp, ScanOptions } from "../adapters/types.js";
import { sha256 } from "../safety/hash.js";

const GENERATOR_VERSION = "0.1.0";

/** Scan all detected local Claude sources (and optional Web ZIP) into a validated IR `MigrationBundle`. */
export async function scanAllSources(options: ScanOptions = {}): Promise<MigrationBundle> {
  const startedAt = Date.now();
  const adapters = [
    new ClaudeCodeSourceAdapter(),
    new ClaudeDesktopSourceAdapter(),
    new ClaudeWebZipSourceAdapter(),
  ];

  const bundles: MigrationBundle[] = [];
  for (const adapter of adapters) {
    if (await adapter.detect(options)) {
      bundles.push(await adapter.scan(options));
    }
  }

  const now = new Date().toISOString();
  const merged: MigrationBundle = {
    schemaVersion: "1.0.0",
    bundleId: randomUUID(),
    createdAt: now,
    generator: { name: "agent-memory-bridge", version: GENERATOR_VERSION },
    sourcesScanned: bundles.flatMap((b) => b.sourcesScanned),
    globalPreferences: bundles.flatMap((b) => b.globalPreferences),
    projectContexts: bundles.flatMap((b) => b.projectContexts),
    skillsAndWorkflows: bundles.flatMap((b) => b.skillsAndWorkflows),
    subagents: bundles.flatMap((b) => b.subagents),
    mcpServers: bundles.flatMap((b) => b.mcpServers),
    episodicFacts: bundles.flatMap((b) => b.episodicFacts),
    warnings: bundles.flatMap((b) => b.warnings),
    unconvertibleItems: bundles.flatMap((b) => b.unconvertibleItems),
    redactions: bundles.flatMap((b) => b.redactions),
    stats: {
      totalItems: bundles.reduce((acc, b) => acc + b.stats.totalItems, 0),
      countsByType: {
        globalPreferences: bundles.reduce(
          (acc, b) => acc + b.stats.countsByType.globalPreferences,
          0,
        ),
        projectContexts: bundles.reduce((acc, b) => acc + b.stats.countsByType.projectContexts, 0),
        skillsAndWorkflows: bundles.reduce(
          (acc, b) => acc + b.stats.countsByType.skillsAndWorkflows,
          0,
        ),
        subagents: bundles.reduce((acc, b) => acc + b.stats.countsByType.subagents, 0),
        mcpServers: bundles.reduce((acc, b) => acc + b.stats.countsByType.mcpServers, 0),
        episodicFacts: bundles.reduce((acc, b) => acc + b.stats.countsByType.episodicFacts, 0),
        unconvertibleItems: bundles.reduce(
          (acc, b) => acc + b.stats.countsByType.unconvertibleItems,
          0,
        ),
      },
      totalBytesScanned: bundles.reduce((acc, b) => acc + b.stats.totalBytesScanned, 0),
      conversationsScanned: bundles.reduce(
        (acc, b) => acc + (b.stats.conversationsScanned ?? 0),
        0,
      ),
      conversationsKept: bundles.reduce((acc, b) => acc + (b.stats.conversationsKept ?? 0), 0),
      durationMs: Date.now() - startedAt,
    },
  };

  return MigrationBundleSchema.parse(merged);
}

export interface PlanAntigravityOptions {
  scope: "global" | "workspace" | "all";
  homeDir?: string;
  workspaceRoot?: string;
  pluginName?: string;
  bridgeLegacySse?: boolean;
  exportMemoryBank?: boolean;
  exportMcpMemory?: boolean;
  exportMem0?: boolean;
}

/** Plan Antigravity plugin, workspace `.agents/`, and optional persistent memory store emissions. */
export async function planAntigravityMigration(
  bundle: MigrationBundle,
  options: PlanAntigravityOptions,
): Promise<MigrationPlan> {
  const home = options.homeDir ?? homedir();
  const pluginName = options.pluginName ?? "imported-claude";
  const plans: MigrationPlan[] = [];
  const extraOps: PlannedFileOp[] = [];
  const memoryDir = join(home, ".agent-memory-bridge", "memory");
  const mcpGraphPath = join(memoryDir, "mcp-graph.jsonl");

  // Optionally wire @modelcontextprotocol/server-memory into the plugin mcp_config.json
  let effectiveBundle = bundle;
  if (options.exportMcpMemory && bundle.episodicFacts.length > 0) {
    const graphJsonl = exportMcpMemoryGraphJsonl(bundle.episodicFacts);
    extraOps.push({
      targetPath: mcpGraphPath,
      content: graphJsonl,
      sourceRef: "amb:mcp-memory-graph",
      sourceHash: sha256(graphJsonl),
      isVcsTracked: false,
    });

    const serverEntry = buildMcpMemoryServerEntry(mcpGraphPath);
    effectiveBundle = {
      ...bundle,
      mcpServers: [
        ...bundle.mcpServers,
        {
          id: "mcp-user-imported-memory",
          name: "imported-memory",
          scope: "user",
          disabled: false,
          transport: {
            kind: "stdio",
            command: serverEntry.command,
            args: serverEntry.args,
            cwdResolved: true,
            env: {
              MEMORY_FILE_PATH: {
                kind: "literal",
                value: mcpGraphPath,
                isSecretSuspected: false,
              },
            },
          },
          variables: [],
          droppedSourceFields: [],
          provenance: {
            sourceSystem: "antigravity",
            sourceScope: "user",
            extractedAt: new Date().toISOString(),
            contentHash: sha256(mcpGraphPath),
            parserVersion: GENERATOR_VERSION,
          },
        },
      ],
    };
  }

  if (options.exportMemoryBank && bundle.episodicFacts.length > 0) {
    extraOps.push(...buildMemoryBankOps(bundle.episodicFacts, memoryDir, false));
  }

  if (options.exportMem0 && bundle.episodicFacts.length > 0) {
    const mem0Json = exportMem0BatchJson(bundle.episodicFacts);
    extraOps.push({
      targetPath: join(memoryDir, "mem0-export.json"),
      content: mem0Json,
      sourceRef: "amb:mem0-export",
      sourceHash: sha256(mem0Json),
      isVcsTracked: false,
    });
  }

  if (options.scope === "global" || options.scope === "all") {
    const pluginAdapter = new AntigravityPluginTargetAdapter();
    const pluginDir = join(home, ".gemini", "config", "plugins", pluginName);
    plans.push(
      await pluginAdapter.plan(effectiveBundle, {
        targetRoot: pluginDir,
        isVcsTracked: false,
        bridgeLegacySse: options.bridgeLegacySse,
      }),
    );
  }

  if ((options.scope === "workspace" || options.scope === "all") && options.workspaceRoot) {
    const wsAdapter = new AntigravityWorkspaceTargetAdapter();
    plans.push(
      await wsAdapter.plan(effectiveBundle, {
        targetRoot: options.workspaceRoot,
        namespacePrefix: `${pluginName}-`,
        isVcsTracked: true,
      }),
    );
  }

  return {
    planId: randomUUID(),
    createdAt: new Date().toISOString(),
    targetSystem: "antigravity",
    operations: [...plans.flatMap((p) => p.operations), ...extraOps],
    warnings: plans.flatMap((p) => p.warnings),
    unconvertibleItems: plans.flatMap((p) => p.unconvertibleItems),
  };
}
