import { randomUUID } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type {
  GlobalPreference,
  McpServerConfig,
  MigrationBundle,
  MigrationWarning,
  ProjectContext,
  SkillOrWorkflow,
} from "@agent-memory-bridge/ir";
import { parseFrontmatter, serializeFrontmatter } from "../../parsers/frontmatter.js";
import { extractFirstParagraph, rewriteClaudePlaceholders } from "../../parsers/markdown.js";
import { normalizeMcpServers } from "../../parsers/mcp-normalizer.js";
import { toSlug } from "../../parsers/slug.js";
import { parseCodexMcpToml, serializeCodexMcpToml } from "../../parsers/toml.js";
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
const CODEX_AGENTS_MD_MAX_BYTES = 32_768;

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

export class CodexSourceAdapter implements SourceAdapter {
  readonly id = "codex";
  readonly sourceSystem = "codex" as const;

  async detect(options: ScanOptions): Promise<boolean> {
    const home = options.homeDir ?? homedir();
    const checks = [
      join(home, ".codex", "config.toml"),
      join(home, ".codex", "AGENTS.md"),
      ...(options.workspaceRoot ? [join(options.workspaceRoot, "AGENTS.md")] : []),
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
    const codexDir = join(home, ".codex");

    const globalPreferences: GlobalPreference[] = [];
    const projectContexts: ProjectContext[] = [];
    const skillsAndWorkflows: SkillOrWorkflow[] = [];
    const mcpServers: McpServerConfig[] = [];
    const warnings: MigrationWarning[] = [];
    let totalBytesScanned = 0;

    // 1. ~/.codex/config.toml
    const configTomlPath = join(codexDir, "config.toml");
    const tomlRaw = await readTextIfExists(configTomlPath);
    if (tomlRaw) {
      totalBytesScanned += Buffer.byteLength(tomlRaw, "utf8");
      const rawServers = parseCodexMcpToml(tomlRaw);
      const res = normalizeMcpServers(
        rawServers,
        {
          sourceSystem: "codex",
          sourceScope: "user",
          sourcePath: configTomlPath,
          extractedAt: now,
          parserVersion: PARSER_VERSION,
        },
        "user",
      );
      mcpServers.push(...res.servers);
      warnings.push(...res.warnings);
    }

    // 2. ~/.codex/AGENTS.md
    const globalAgentsPath = join(codexDir, "AGENTS.md");
    const globalAgentsRaw = await readTextIfExists(globalAgentsPath);
    if (globalAgentsRaw) {
      totalBytesScanned += Buffer.byteLength(globalAgentsRaw, "utf8");
      globalPreferences.push({
        id: "codex-global-instructions",
        title: "Codex Global AGENTS.md",
        category: "general",
        content: globalAgentsRaw.trim(),
        trigger: "always_on",
        priority: "normal",
        byteSize: Buffer.byteLength(globalAgentsRaw, "utf8"),
        tags: ["codex", "global"],
        toolReferencesRewritten: [],
        provenance: {
          sourceSystem: "codex",
          sourceScope: "user",
          sourcePath: globalAgentsPath,
          extractedAt: now,
          contentHash: sha256(globalAgentsRaw),
          parserVersion: PARSER_VERSION,
        },
      });
    }

    // 3. ~/.codex/skills/*/SKILL.md & ~/.codex/prompts/*.md
    try {
      for (const folder of await readdir(join(codexDir, "skills"))) {
        const skillPath = join(codexDir, "skills", folder, "SKILL.md");
        const raw = await readTextIfExists(skillPath);
        if (!raw) continue;
        totalBytesScanned += Buffer.byteLength(raw, "utf8");
        const fm = parseFrontmatter(raw);
        const slug = toSlug(
          typeof fm.data.name === "string" && fm.data.name.length > 0 ? fm.data.name : folder,
        );
        const description =
          typeof fm.data.description === "string" && fm.data.description.trim().length > 0
            ? fm.data.description.trim()
            : extractFirstParagraph(fm.body) || `Imported Codex skill '${slug}'.`;
        skillsAndWorkflows.push({
          id: `codex-skill-${slug}`,
          slug,
          name: slug,
          kind: "skill",
          scope: "user",
          description,
          instructions: fm.body.trim(),
          argumentPlaceholders: [],
          triggerPatterns: [],
          supportingFiles: [],
          provenance: {
            sourceSystem: "codex",
            sourceScope: "user",
            sourcePath: skillPath,
            extractedAt: now,
            contentHash: sha256(raw),
            parserVersion: PARSER_VERSION,
          },
        });
      }
    } catch {
      // No ~/.codex/skills
    }

    try {
      for (const file of await readdir(join(codexDir, "prompts"))) {
        if (!file.endsWith(".md")) continue;
        const promptPath = join(codexDir, "prompts", file);
        const raw = await readTextIfExists(promptPath);
        if (!raw) continue;
        totalBytesScanned += Buffer.byteLength(raw, "utf8");
        const fm = parseFrontmatter(raw);
        const slug = toSlug(file.replace(/\.md$/, ""));
        const rewritten = rewriteClaudePlaceholders(fm.body.trim());
        skillsAndWorkflows.push({
          id: `codex-prompt-${slug}`,
          slug,
          name: slug,
          kind: "prompt-template",
          scope: "user",
          description:
            typeof fm.data.description === "string" && fm.data.description.trim().length > 0
              ? fm.data.description.trim()
              : extractFirstParagraph(fm.body) || `Imported Codex prompt '${slug}'.`,
          instructions: rewritten.content,
          argumentPlaceholders: rewritten.placeholders,
          triggerPatterns: [`/${slug}`],
          supportingFiles: [],
          provenance: {
            sourceSystem: "codex",
            sourceScope: "user",
            sourcePath: promptPath,
            extractedAt: now,
            contentHash: sha256(raw),
            parserVersion: PARSER_VERSION,
          },
        });
      }
    } catch {
      // No ~/.codex/prompts
    }

    // 4. Workspace AGENTS.md
    if (options.workspaceRoot) {
      const wsAgentsPath = join(options.workspaceRoot, "AGENTS.md");
      const wsAgentsRaw = await readTextIfExists(wsAgentsPath);
      if (wsAgentsRaw) {
        totalBytesScanned += Buffer.byteLength(wsAgentsRaw, "utf8");
        projectContexts.push({
          id: `codex-proj-${toSlug(basename(options.workspaceRoot))}`,
          projectName: basename(options.workspaceRoot),
          workspaceRoot: options.workspaceRoot,
          instructions: [
            {
              id: `codex-inst-${toSlug(basename(options.workspaceRoot))}`,
              slug: `${toSlug(basename(options.workspaceRoot))}-agents`,
              title: "AGENTS.md",
              content: wsAgentsRaw.trim(),
              trigger: "always_on",
              globs: [],
              importedPaths: [],
              isLocalOnly: false,
              byteSize: Buffer.byteLength(wsAgentsRaw, "utf8"),
              provenance: {
                sourceSystem: "codex",
                sourceScope: "project",
                sourcePath: wsAgentsPath,
                projectId: options.workspaceRoot,
                extractedAt: now,
                contentHash: sha256(wsAgentsRaw),
                parserVersion: PARSER_VERSION,
              },
            },
          ],
          referenceDocs: [],
          provenance: {
            sourceSystem: "codex",
            sourceScope: "project",
            sourcePath: wsAgentsPath,
            projectId: options.workspaceRoot,
            extractedAt: now,
            contentHash: sha256(wsAgentsRaw),
            parserVersion: PARSER_VERSION,
          },
        });
      }
    }

    const totalItems =
      globalPreferences.length +
      projectContexts.length +
      skillsAndWorkflows.length +
      mcpServers.length;

    return {
      schemaVersion: "1.0.0",
      bundleId: randomUUID(),
      createdAt: now,
      generator: { name: "agent-memory-bridge", version: PARSER_VERSION },
      sourcesScanned: [
        {
          sourceSystem: "codex",
          location: options.workspaceRoot ?? codexDir,
          scannedAt: now,
          itemCount: totalItems,
        },
      ],
      globalPreferences,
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
          globalPreferences: globalPreferences.length,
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

export class CodexTargetAdapter implements TargetAdapter {
  readonly id = "codex";
  readonly capabilities: TargetCapabilityMatrix = {
    supportsRules: true,
    supportsGlobRules: false,
    supportsSkills: true,
    supportsSubagents: false,
    supportsMcpStdio: true,
    supportsMcpStreamableHttp: true,
    supportsMcpLegacySse: false,
    maxRuleFileBytes: CODEX_AGENTS_MD_MAX_BYTES,
  };

  async plan(bundle: MigrationBundle, options: EmitOptions): Promise<MigrationPlan> {
    const isVcsTracked = options.isVcsTracked ?? true;
    const ops: PlannedFileOp[] = [];
    const warnings: MigrationWarning[] = [];

    const sections: string[] = [];
    for (const pref of bundle.globalPreferences) {
      sections.push(`# ${pref.title}\n\n${pref.content}`);
    }
    for (const proj of bundle.projectContexts) {
      for (const inst of proj.instructions) {
        sections.push(`# ${inst.title}\n\n${inst.content}`);
      }
    }

    if (sections.length > 0) {
      const agentsMd = `${sections.join("\n\n---\n\n")}\n`;
      if (Buffer.byteLength(agentsMd, "utf8") > CODEX_AGENTS_MD_MAX_BYTES) {
        warnings.push({
          code: "BUDGET_THRESHOLD_EXCEEDED",
          severity: "warn",
          message: `Emitted AGENTS.md exceeds Codex's ${CODEX_AGENTS_MD_MAX_BYTES}-byte default project_doc_max_bytes limit.`,
        });
      }
      ops.push({
        targetPath: join(options.targetRoot, "AGENTS.md"),
        content: agentsMd,
        sourceRef: "amb:codex-agents-md",
        sourceHash: sha256(agentsMd),
        isVcsTracked,
      });
    }

    for (const skill of bundle.skillsAndWorkflows) {
      ops.push({
        targetPath: join(options.targetRoot, ".codex", "skills", skill.slug, "SKILL.md"),
        content: serializeFrontmatter(
          { name: skill.slug, description: skill.description },
          skill.instructions,
        ),
        sourceRef: skill.provenance.sourcePath ?? skill.id,
        sourceHash: skill.provenance.contentHash,
        isVcsTracked,
      });
    }

    if (bundle.mcpServers.length > 0) {
      const toml = serializeCodexMcpToml(bundle.mcpServers);
      ops.push({
        targetPath: join(options.targetRoot, ".codex", "config.toml"),
        content: toml,
        mode: 0o600,
        sourceRef: "amb:codex-config-toml",
        sourceHash: sha256(toml),
        isVcsTracked: false,
      });
    }

    return {
      planId: randomUUID(),
      createdAt: new Date().toISOString(),
      targetSystem: this.id,
      operations: ops,
      warnings,
      unconvertibleItems: [],
    };
  }
}
