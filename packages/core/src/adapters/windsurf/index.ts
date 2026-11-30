import { randomUUID } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type {
  McpServerConfig,
  MigrationBundle,
  MigrationWarning,
  ProjectContext,
  ProjectInstruction,
  SkillOrWorkflow,
} from "@agent-memory-bridge/ir";
import { parseFrontmatter, serializeFrontmatter } from "../../parsers/frontmatter.js";
import { normalizeAntigravityGlobs } from "../../parsers/globs.js";
import { extractFirstParagraph } from "../../parsers/markdown.js";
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

export class WindsurfSourceAdapter implements SourceAdapter {
  readonly id = "windsurf";
  readonly sourceSystem = "windsurf" as const;

  async detect(options: ScanOptions): Promise<boolean> {
    const home = options.homeDir ?? homedir();
    const checks = [
      join(home, ".codeium", "windsurf", "mcp_config.json"),
      ...(options.workspaceRoot
        ? [
            join(options.workspaceRoot, ".windsurf", "rules"),
            join(options.workspaceRoot, ".windsurf", "workflows"),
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
    const skillsAndWorkflows: SkillOrWorkflow[] = [];
    let totalBytesScanned = 0;

    const mcpPath = join(home, ".codeium", "windsurf", "mcp_config.json");
    const mcpRaw = await readTextIfExists(mcpPath);
    if (mcpRaw) {
      totalBytesScanned += Buffer.byteLength(mcpRaw, "utf8");
      try {
        const parsed = JSON.parse(mcpRaw) as Record<string, unknown>;
        if (parsed.mcpServers && typeof parsed.mcpServers === "object") {
          const res = normalizeMcpServers(
            parsed.mcpServers as Record<string, unknown>,
            {
              sourceSystem: "windsurf",
              sourceScope: "user",
              sourcePath: mcpPath,
              extractedAt: now,
              parserVersion: PARSER_VERSION,
            },
            "user",
          );
          mcpServers.push(...res.servers);
          warnings.push(...res.warnings);
        }
      } catch {
        // Ignore malformed mcp_config.json
      }
    }

    if (options.workspaceRoot) {
      const ws = options.workspaceRoot;
      const rulesDir = join(ws, ".windsurf", "rules");
      const instructions: ProjectInstruction[] = [];
      try {
        for (const file of await readdir(rulesDir)) {
          if (!file.endsWith(".md")) continue;
          const fullPath = join(rulesDir, file);
          const raw = await readTextIfExists(fullPath);
          if (!raw) continue;
          totalBytesScanned += Buffer.byteLength(raw, "utf8");
          const fm = parseFrontmatter(raw);
          const trigRaw = typeof fm.data.trigger === "string" ? fm.data.trigger : "always_on";
          const trigger: ProjectInstruction["trigger"] =
            trigRaw === "glob" || trigRaw === "model_decision" || trigRaw === "manual"
              ? trigRaw
              : "always_on";
          const globs =
            typeof fm.data.globs === "string"
              ? fm.data.globs
                  .split(",")
                  .map((g) => g.trim())
                  .filter((g) => g.length > 0)
              : [];

          instructions.push({
            id: `windsurf-rule-${toSlug(file.replace(/\.md$/, ""))}`,
            slug: toSlug(file.replace(/\.md$/, "")),
            title: file.replace(/\.md$/, ""),
            description: typeof fm.data.description === "string" ? fm.data.description : undefined,
            content: fm.body.trim(),
            trigger,
            globs,
            importedPaths: [],
            isLocalOnly: false,
            byteSize: Buffer.byteLength(fm.body, "utf8"),
            provenance: {
              sourceSystem: "windsurf",
              sourceScope: "project",
              sourcePath: fullPath,
              projectId: ws,
              extractedAt: now,
              contentHash: sha256(raw),
              parserVersion: PARSER_VERSION,
            },
          });
        }
      } catch {
        // No .windsurf/rules
      }

      if (instructions.length > 0) {
        projectContexts.push({
          id: `windsurf-proj-${toSlug(basename(ws))}`,
          projectName: basename(ws),
          workspaceRoot: ws,
          instructions,
          referenceDocs: [],
          provenance: {
            sourceSystem: "windsurf",
            sourceScope: "project",
            sourcePath: ws,
            projectId: ws,
            extractedAt: now,
            contentHash: sha256(ws),
            parserVersion: PARSER_VERSION,
          },
        });
      }

      const wfDir = join(ws, ".windsurf", "workflows");
      try {
        for (const file of await readdir(wfDir)) {
          if (!file.endsWith(".md")) continue;
          const fullPath = join(wfDir, file);
          const raw = await readTextIfExists(fullPath);
          if (!raw) continue;
          totalBytesScanned += Buffer.byteLength(raw, "utf8");
          const fm = parseFrontmatter(raw);
          const slug = toSlug(file.replace(/\.md$/, ""));
          const description =
            typeof fm.data.description === "string" && fm.data.description.trim().length > 0
              ? fm.data.description.trim()
              : extractFirstParagraph(fm.body) || `Imported Windsurf workflow '${slug}'.`;

          skillsAndWorkflows.push({
            id: `windsurf-wf-${slug}`,
            slug,
            name: slug,
            kind: "workflow",
            scope: "project",
            projectRef: ws,
            description,
            instructions: fm.body.trim(),
            argumentPlaceholders: [],
            triggerPatterns: [`/${slug}`],
            supportingFiles: [],
            provenance: {
              sourceSystem: "windsurf",
              sourceScope: "project",
              sourcePath: fullPath,
              projectId: ws,
              extractedAt: now,
              contentHash: sha256(raw),
              parserVersion: PARSER_VERSION,
            },
          });
        }
      } catch {
        // No .windsurf/workflows
      }
    }

    const totalItems = projectContexts.length + skillsAndWorkflows.length + mcpServers.length;
    return {
      schemaVersion: "1.0.0",
      bundleId: randomUUID(),
      createdAt: now,
      generator: { name: "agent-memory-bridge", version: PARSER_VERSION },
      sourcesScanned: [
        {
          sourceSystem: "windsurf",
          location: options.workspaceRoot ?? join(home, ".codeium", "windsurf"),
          scannedAt: now,
          itemCount: totalItems,
        },
      ],
      globalPreferences: [],
      projectContexts,
      skillsAndWorkflows,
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
          skillsAndWorkflows: skillsAndWorkflows.length,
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

export class WindsurfTargetAdapter implements TargetAdapter {
  readonly id = "windsurf";
  readonly capabilities: TargetCapabilityMatrix = {
    supportsRules: true,
    supportsGlobRules: true,
    supportsSkills: true,
    supportsSubagents: false,
    supportsMcpStdio: true,
    supportsMcpStreamableHttp: true,
    supportsMcpLegacySse: false,
  };

  async plan(bundle: MigrationBundle, options: EmitOptions): Promise<MigrationPlan> {
    const prefix = options.namespacePrefix ?? "imported-";
    const isVcsTracked = options.isVcsTracked ?? true;
    const ops: PlannedFileOp[] = [];
    const rulesDir = join(options.targetRoot, ".windsurf", "rules");
    const wfDir = join(options.targetRoot, ".windsurf", "workflows");

    for (const pref of bundle.globalPreferences) {
      const slug = toSlug(pref.id.replace(/^claude-/, ""));
      ops.push({
        targetPath: join(rulesDir, `${prefix}${slug}.md`),
        content: serializeFrontmatter({ trigger: pref.trigger }, pref.content),
        sourceRef: pref.provenance.sourcePath ?? pref.id,
        sourceHash: pref.provenance.contentHash,
        isVcsTracked,
      });
    }

    for (const proj of bundle.projectContexts) {
      for (const inst of proj.instructions) {
        ops.push({
          targetPath: join(rulesDir, `${prefix}${inst.slug}.md`),
          content: serializeFrontmatter(
            {
              trigger: inst.trigger,
              description: inst.trigger === "model_decision" ? inst.description : undefined,
              globs:
                inst.trigger === "glob" && inst.globs.length > 0
                  ? normalizeAntigravityGlobs(inst.globs)
                  : undefined,
            },
            inst.content,
          ),
          sourceRef: inst.provenance.sourcePath ?? inst.id,
          sourceHash: inst.provenance.contentHash,
          isVcsTracked,
        });
      }
    }

    for (const skill of bundle.skillsAndWorkflows) {
      ops.push({
        targetPath: join(wfDir, `${prefix}${skill.slug}.md`),
        content: serializeFrontmatter({ description: skill.description }, skill.instructions),
        sourceRef: skill.provenance.sourcePath ?? skill.id,
        sourceHash: skill.provenance.contentHash,
        isVcsTracked,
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
