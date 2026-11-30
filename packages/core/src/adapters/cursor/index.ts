import { randomUUID } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type {
  EnvValue,
  McpServerConfig,
  MigrationBundle,
  MigrationWarning,
  ProjectContext,
  ProjectInstruction,
} from "@agent-memory-bridge/ir";
import { parseFrontmatter, serializeFrontmatter } from "../../parsers/frontmatter.js";
import { normalizeMcpServers } from "../../parsers/mcp-normalizer.js";
import { toSlug } from "../../parsers/slug.js";
import { sha256 } from "../../safety/hash.js";
import type {
  EmitOptions,
  MigrationPlan,
  PlannedFileOp,
  ScanOptions,
  SourceAdapter,
  TargetAdapter,
  TargetCapabilityMatrix,
} from "../types.js";

const PARSER_VERSION = "0.1.0";

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function readTextIfExists(p: string): Promise<string | null> {
  try {
    return await readFile(p, "utf8");
  } catch {
    return null;
  }
}

export class CursorSourceAdapter implements SourceAdapter {
  readonly id = "cursor";
  readonly sourceSystem = "cursor" as const;

  async detect(options: ScanOptions): Promise<boolean> {
    const home = options.homeDir ?? homedir();
    const checks = [
      join(home, ".cursor", "mcp.json"),
      ...(options.workspaceRoot
        ? [
            join(options.workspaceRoot, ".cursor", "mcp.json"),
            join(options.workspaceRoot, ".cursor", "rules"),
          ]
        : []),
    ];
    for (const p of checks) {
      if (await pathExists(p)) return true;
    }
    return false;
  }

  async scan(options: ScanOptions): Promise<MigrationBundle> {
    const startedAt = Date.now();
    const now = new Date().toISOString();
    const home = options.homeDir ?? homedir();
    const mcpServers: McpServerConfig[] = [];
    const warnings: MigrationWarning[] = [];
    const projectContexts: ProjectContext[] = [];
    let totalBytesScanned = 0;

    const scanMcpFile = async (filePath: string, scope: "user" | "project"): Promise<void> => {
      const raw = await readTextIfExists(filePath);
      if (!raw) return;
      totalBytesScanned += Buffer.byteLength(raw, "utf8");
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed.mcpServers && typeof parsed.mcpServers === "object") {
          const res = normalizeMcpServers(
            parsed.mcpServers as Record<string, unknown>,
            {
              sourceSystem: "cursor",
              sourceScope: scope,
              sourcePath: filePath,
              projectId: scope === "project" ? options.workspaceRoot : undefined,
              extractedAt: now,
              parserVersion: PARSER_VERSION,
            },
            scope,
            scope === "project" ? options.workspaceRoot : undefined,
          );
          mcpServers.push(...res.servers);
          warnings.push(...res.warnings);
        }
      } catch {
        // Ignore malformed mcp.json
      }
    };

    await scanMcpFile(join(home, ".cursor", "mcp.json"), "user");
    if (options.workspaceRoot) {
      await scanMcpFile(join(options.workspaceRoot, ".cursor", "mcp.json"), "project");

      const rulesDir = join(options.workspaceRoot, ".cursor", "rules");
      const instructions: ProjectInstruction[] = [];
      try {
        const files = await readdir(rulesDir);
        for (const file of files) {
          if (!file.endsWith(".mdc") && !file.endsWith(".md")) continue;
          const fullPath = join(rulesDir, file);
          const raw = await readTextIfExists(fullPath);
          if (!raw) continue;
          totalBytesScanned += Buffer.byteLength(raw, "utf8");
          const fm = parseFrontmatter(raw);
          const alwaysApply = fm.data.alwaysApply === true;
          const globsRaw = fm.data.globs;
          const globs = Array.isArray(globsRaw)
            ? globsRaw
            : typeof globsRaw === "string" && globsRaw.trim().length > 0
              ? globsRaw
                  .split(",")
                  .map((g) => g.trim())
                  .filter((g) => g.length > 0)
              : [];
          const description =
            typeof fm.data.description === "string" ? fm.data.description : undefined;

          const trigger: ProjectInstruction["trigger"] = alwaysApply
            ? "always_on"
            : globs.length > 0
              ? "glob"
              : description
                ? "model_decision"
                : "manual";

          instructions.push({
            id: `cursor-rule-${toSlug(file.replace(/\.mdc?$/, ""))}`,
            slug: toSlug(file.replace(/\.mdc?$/, "")),
            title: file.replace(/\.mdc?$/, ""),
            description,
            content: fm.body.trim(),
            trigger,
            globs,
            importedPaths: [],
            isLocalOnly: false,
            byteSize: Buffer.byteLength(fm.body, "utf8"),
            provenance: {
              sourceSystem: "cursor",
              sourceScope: "project",
              sourcePath: fullPath,
              projectId: options.workspaceRoot,
              extractedAt: now,
              contentHash: sha256(raw),
              parserVersion: PARSER_VERSION,
            },
          });
        }
      } catch {
        // No .cursor/rules
      }

      if (instructions.length > 0) {
        projectContexts.push({
          id: `cursor-proj-${toSlug(basename(options.workspaceRoot))}`,
          projectName: basename(options.workspaceRoot),
          workspaceRoot: options.workspaceRoot,
          instructions,
          referenceDocs: [],
          provenance: {
            sourceSystem: "cursor",
            sourceScope: "project",
            sourcePath: options.workspaceRoot,
            projectId: options.workspaceRoot,
            extractedAt: now,
            contentHash: sha256(options.workspaceRoot),
            parserVersion: PARSER_VERSION,
          },
        });
      }
    }

    const totalItems = projectContexts.length + mcpServers.length;
    return {
      schemaVersion: "1.0.0",
      bundleId: randomUUID(),
      createdAt: now,
      generator: { name: "agent-memory-bridge", version: PARSER_VERSION },
      sourcesScanned: [
        {
          sourceSystem: "cursor",
          location: options.workspaceRoot ?? join(home, ".cursor"),
          scannedAt: now,
          itemCount: totalItems,
        },
      ],
      globalPreferences: [],
      projectContexts,
      skillsAndWorkflows: [],
      subagents: [],
      mcpServers,
      episodicFacts: [],
      warnings,
      unconvertibleItems: [],
      redactions: [],
      stats: {
        totalItems,
        countsByType: {
          globalPreferences: 0,
          projectContexts: projectContexts.length,
          skillsAndWorkflows: 0,
          subagents: 0,
          mcpServers: mcpServers.length,
          episodicFacts: 0,
          unconvertibleItems: 0,
        },
        totalBytesScanned,
        durationMs: Date.now() - startedAt,
      },
    };
  }
}

function toCursorEnvString(val: EnvValue): string {
  switch (val.kind) {
    case "env-passthrough":
      return `\${env:${val.varName}}`;
    case "variable-ref":
      return val.template.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, "${env:$1}");
    case "literal":
      return val.value;
  }
}

export class CursorTargetAdapter implements TargetAdapter {
  readonly id = "cursor";
  readonly capabilities: TargetCapabilityMatrix = {
    supportsRules: true,
    supportsGlobRules: true,
    supportsSkills: false,
    supportsSubagents: false,
    supportsMcpStdio: true,
    supportsMcpStreamableHttp: true,
    supportsMcpLegacySse: true,
  };

  async plan(bundle: MigrationBundle, options: EmitOptions): Promise<MigrationPlan> {
    const prefix = options.namespacePrefix ?? "imported-";
    const isVcsTracked = options.isVcsTracked ?? true;
    const ops: PlannedFileOp[] = [];
    const rulesDir = join(options.targetRoot, ".cursor", "rules");

    for (const pref of bundle.globalPreferences) {
      const slug = toSlug(pref.id.replace(/^claude-/, ""));
      const content = serializeFrontmatter(
        {
          description: pref.title,
          alwaysApply: pref.trigger === "always_on",
        },
        pref.content,
      );
      ops.push({
        targetPath: join(rulesDir, `${prefix}${slug}.mdc`),
        content,
        sourceRef: pref.provenance.sourcePath ?? pref.id,
        sourceHash: pref.provenance.contentHash,
        isVcsTracked,
      });
    }

    for (const proj of bundle.projectContexts) {
      for (const inst of proj.instructions) {
        const content = serializeFrontmatter(
          {
            description: inst.description ?? inst.title,
            globs: inst.globs.length > 0 ? inst.globs.join(", ") : undefined,
            alwaysApply: inst.trigger === "always_on",
          },
          inst.content,
        );
        ops.push({
          targetPath: join(rulesDir, `${prefix}${inst.slug}.mdc`),
          content,
          sourceRef: inst.provenance.sourcePath ?? inst.id,
          sourceHash: inst.provenance.contentHash,
          isVcsTracked,
        });
      }
    }

    if (bundle.mcpServers.length > 0) {
      const mcpServers: Record<string, Record<string, unknown>> = {};
      for (const s of bundle.mcpServers) {
        if (s.transport.kind === "stdio") {
          const env: Record<string, string> = {};
          for (const [k, v] of Object.entries(s.transport.env)) {
            env[k] = toCursorEnvString(v);
          }
          mcpServers[s.name] = {
            command: s.transport.command,
            ...(s.transport.args.length > 0 ? { args: s.transport.args } : {}),
            ...(Object.keys(env).length > 0 ? { env } : {}),
          };
        } else {
          mcpServers[s.name] = { url: s.transport.url };
        }
      }
      const mcpJson = `${JSON.stringify({ mcpServers }, null, 2)}\n`;
      ops.push({
        targetPath: join(options.targetRoot, ".cursor", "mcp.json"),
        content: mcpJson,
        mode: 0o600,
        sourceRef: "amb:cursor-mcp",
        sourceHash: sha256(mcpJson),
        isVcsTracked: false,
      });
    }

    return {
      planId: randomUUID(),
      createdAt: new Date().toISOString(),
      targetSystem: this.id,
      operations: ops,
      warnings: [],
      unconvertibleItems: [],
    };
  }
}
