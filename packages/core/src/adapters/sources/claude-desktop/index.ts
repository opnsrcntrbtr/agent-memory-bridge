import { randomUUID } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  McpServerConfig,
  MigrationBundle,
  MigrationWarning,
  UnconvertibleItem,
} from "@agent-memory-bridge/ir";
import { normalizeMcpServers } from "../../../parsers/mcp-normalizer.js";
import { sha256 } from "../../../safety/hash.js";
import type { ScanOptions, SourceAdapter } from "../../types.js";

const PARSER_VERSION = "0.1.0";

export function resolveClaudeDesktopDir(options: ScanOptions): string {
  if (options.claudeDesktopDir) {
    return options.claudeDesktopDir;
  }
  const home = options.homeDir ?? homedir();
  switch (process.platform) {
    case "darwin":
      return join(home, "Library", "Application Support", "Claude");
    case "win32":
      return join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "Claude");
    default:
      return join(home, ".config", "Claude");
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export class ClaudeDesktopSourceAdapter implements SourceAdapter {
  readonly id = "claude-desktop";
  readonly sourceSystem = "claude-desktop" as const;

  async detect(options: ScanOptions): Promise<boolean> {
    const dir = resolveClaudeDesktopDir(options);
    return pathExists(join(dir, "claude_desktop_config.json"));
  }

  async scan(options: ScanOptions): Promise<MigrationBundle> {
    const startedAt = Date.now();
    const now = new Date().toISOString();
    const desktopDir = resolveClaudeDesktopDir(options);
    const configPath = join(desktopDir, "claude_desktop_config.json");

    const mcpServers: McpServerConfig[] = [];
    const warnings: MigrationWarning[] = [];
    const unconvertibleItems: UnconvertibleItem[] = [];
    let totalBytesScanned = 0;

    try {
      const raw = await readFile(configPath, "utf8");
      totalBytesScanned += Buffer.byteLength(raw, "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (
        parsed.mcpServers &&
        typeof parsed.mcpServers === "object" &&
        !Array.isArray(parsed.mcpServers)
      ) {
        const res = normalizeMcpServers(
          parsed.mcpServers as Record<string, unknown>,
          {
            sourceSystem: "claude-desktop",
            sourceScope: "user",
            sourcePath: configPath,
            extractedAt: now,
            parserVersion: PARSER_VERSION,
          },
          "user",
        );
        mcpServers.push(...res.servers);
        warnings.push(...res.warnings);
      }
    } catch {
      // Missing or unreadable claude_desktop_config.json
    }

    // Scan unpacked .mcpb / .dxt desktop extensions if present
    const extDir = join(desktopDir, "Claude Extensions");
    try {
      const entries = await readdir(extDir);
      for (const entry of entries) {
        const manifestPath = join(extDir, entry, "manifest.json");
        try {
          const rawManifest = await readFile(manifestPath, "utf8");
          totalBytesScanned += Buffer.byteLength(rawManifest, "utf8");
          const manifest = JSON.parse(rawManifest) as Record<string, unknown>;
          const server = manifest.server as Record<string, unknown> | undefined;
          const mcpCfg = server?.mcp_config as Record<string, unknown> | undefined;
          if (!mcpCfg) continue;

          const extRoot = join(extDir, entry);
          const resolvedRaw = JSON.stringify(mcpCfg).replace(/\$\{__dirname\}/g, extRoot);
          const resolvedCfg = JSON.parse(resolvedRaw) as Record<string, unknown>;

          const res = normalizeMcpServers(
            { [String(manifest.name ?? entry)]: resolvedCfg },
            {
              sourceSystem: "claude-desktop",
              sourceScope: "user",
              sourcePath: manifestPath,
              extractedAt: now,
              parserVersion: PARSER_VERSION,
            },
            "user",
          );
          mcpServers.push(...res.servers);
          warnings.push(...res.warnings);
        } catch {
          // Skip invalid extension manifest
        }
      }
    } catch {
      // No Claude Extensions directory
    }

    // Report Cowork local sessions as non-portable
    const coworkDir = join(desktopDir, "local-agent-mode-sessions");
    if (await pathExists(coworkDir)) {
      unconvertibleItems.push({
        sourceSystem: "claude-cowork",
        kind: "cowork-local-sessions",
        identifier: coworkDir,
        reason: "Cowork local-agent-mode session logs are ephemeral runtime state.",
        provenance: {
          sourceSystem: "claude-cowork",
          sourceScope: "user",
          sourcePath: coworkDir,
          extractedAt: now,
          contentHash: sha256(coworkDir),
          parserVersion: PARSER_VERSION,
        },
      });
    }

    return {
      schemaVersion: "1.0.0",
      bundleId: randomUUID(),
      createdAt: now,
      generator: { name: "agent-memory-bridge", version: PARSER_VERSION },
      sourcesScanned: [
        {
          sourceSystem: "claude-desktop",
          location: desktopDir,
          scannedAt: now,
          itemCount: mcpServers.length,
        },
      ],
      globalPreferences: [],
      projectContexts: [],
      skillsAndWorkflows: [],
      subagents: [],
      mcpServers,
      episodicFacts: [],
      warnings,
      unconvertibleItems,
      redactions: [],
      stats: {
        totalItems: mcpServers.length,
        countsByType: {
          globalPreferences: 0,
          projectContexts: 0,
          skillsAndWorkflows: 0,
          subagents: 0,
          mcpServers: mcpServers.length,
          episodicFacts: 0,
          unconvertibleItems: unconvertibleItems.length,
        },
        totalBytesScanned,
        durationMs: Date.now() - startedAt,
      },
    };
  }
}
