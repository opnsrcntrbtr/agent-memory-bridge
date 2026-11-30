import { randomUUID } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import type {
  CanonicalTool,
  EpisodicFact,
  GlobalPreference,
  McpServerConfig,
  MigrationBundle,
  MigrationWarning,
  ProjectContext,
  ProjectInstruction,
  Provenance,
  SkillOrWorkflow,
  SubagentDefinition,
  SupportingFile,
  UnconvertibleItem,
} from "@agent-memory-bridge/ir";
import { parseFrontmatter } from "../../../parsers/frontmatter.js";
import {
  extractFirstParagraph,
  resolveClaudeImports,
  rewriteClaudePlaceholders,
} from "../../../parsers/markdown.js";
import { normalizeMcpServers } from "../../../parsers/mcp-normalizer.js";
import { toSlug } from "../../../parsers/slug.js";
import { sha256 } from "../../../safety/hash.js";
import type { ScanOptions, SourceAdapter } from "../../types.js";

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

async function listDirSafe(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

function encodeClaudeProjectPath(absPath: string): string {
  return absPath.replace(/[\\/]+|\s+/g, "-");
}

function mapClaudeTools(rawToolsVal: unknown): SubagentDefinition["toolGrants"] {
  if (rawToolsVal === undefined || rawToolsVal === "") {
    return {
      mode: "all",
      canonicalTools: [
        "file_read",
        "file_edit",
        "file_write",
        "shell_exec",
        "task_manage",
        "web_search",
      ],
      rawSourceTools: [],
      unmappedTools: [],
    };
  }

  const rawList = Array.isArray(rawToolsVal)
    ? rawToolsVal.map((t) => String(t).trim())
    : String(rawToolsVal)
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);

  const canonical = new Set<CanonicalTool>();
  const unmapped: string[] = [];

  for (const rawTool of rawList) {
    const baseName = rawTool.split("(")[0]?.trim() ?? rawTool;
    switch (baseName) {
      case "Read":
      case "Glob":
      case "Grep":
      case "LS":
        canonical.add("file_read");
        break;
      case "Edit":
      case "MultiEdit":
        canonical.add("file_edit");
        break;
      case "Write":
        canonical.add("file_write");
        break;
      case "Bash":
        canonical.add("shell_exec");
        canonical.add("task_manage");
        break;
      case "WebSearch":
      case "WebFetch":
        canonical.add("web_search");
        break;
      default:
        unmapped.push(rawTool);
    }
  }

  return {
    mode: "explicit",
    canonicalTools: [...canonical],
    rawSourceTools: rawList,
    unmappedTools: unmapped,
  };
}

async function collectSupportingFiles(skillDir: string): Promise<SupportingFile[]> {
  const subdirs: Array<{
    dir: string;
    kind: SupportingFile["kind"];
  }> = [
    { dir: "scripts", kind: "script" },
    { dir: "references", kind: "reference" },
    { dir: "examples", kind: "example" },
    { dir: "resources", kind: "asset" },
  ];

  const files: SupportingFile[] = [];

  async function walk(currentDir: string, kind: SupportingFile["kind"]): Promise<void> {
    const entries = await listDirSafe(currentDir);
    for (const entry of entries) {
      const fullPath = join(currentDir, entry);
      const children = await listDirSafe(fullPath);
      if (children.length > 0) {
        await walk(fullPath, kind);
        continue;
      }
      const content = await readTextIfExists(fullPath);
      if (content === null) continue;
      files.push({
        relativePath: relative(skillDir, fullPath).replace(/\\/g, "/"),
        kind,
        encoding: "utf8",
        content,
        executable: kind === "script",
        contentHash: sha256(content),
      });
    }
  }

  for (const sub of subdirs) {
    const fullSub = join(skillDir, sub.dir);
    if (await pathExists(fullSub)) {
      await walk(fullSub, sub.kind);
    }
  }
  return files;
}

export class ClaudeCodeSourceAdapter implements SourceAdapter {
  readonly id = "claude-code";
  readonly sourceSystem = "claude-code" as const;

  async detect(options: ScanOptions): Promise<boolean> {
    const home = options.homeDir ?? homedir();
    const checks = [
      join(home, ".claude"),
      join(home, ".claude.json"),
      ...(options.workspaceRoot
        ? [
            join(options.workspaceRoot, "CLAUDE.md"),
            join(options.workspaceRoot, ".claude"),
            join(options.workspaceRoot, ".mcp.json"),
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
    const claudeDir = join(home, ".claude");
    const claudeJsonPath = join(home, ".claude.json");

    const globalPreferences: GlobalPreference[] = [];
    const projectContexts: ProjectContext[] = [];
    const skillsAndWorkflows: SkillOrWorkflow[] = [];
    const subagents: SubagentDefinition[] = [];
    const mcpServers: McpServerConfig[] = [];
    const episodicFacts: EpisodicFact[] = [];
    const warnings: MigrationWarning[] = [];
    const unconvertibleItems: UnconvertibleItem[] = [];
    let totalBytesScanned = 0;

    const makeProv = (
      sourceScope: "user" | "project",
      sourcePath: string,
      content: string,
      projectId?: string,
    ): Provenance => {
      totalBytesScanned += Buffer.byteLength(content, "utf8");
      return {
        sourceSystem: "claude-code",
        sourceScope,
        sourcePath,
        projectId,
        extractedAt: now,
        contentHash: sha256(content),
        parserVersion: PARSER_VERSION,
      };
    };

    // 1. Global CLAUDE.md
    const globalClaudeMdPath = join(claudeDir, "CLAUDE.md");
    const globalClaudeMd = await readTextIfExists(globalClaudeMdPath);
    if (globalClaudeMd !== null) {
      const resolved = await resolveClaudeImports(globalClaudeMd, claudeDir, {
        homeDir: home,
      });
      for (const warnMsg of resolved.warnings) {
        warnings.push({
          code: "UNRESOLVED_RELATIVE_PATH",
          severity: "warn",
          message: warnMsg,
        });
      }
      globalPreferences.push({
        id: "claude-global-instructions",
        title: "Claude Code Global Instructions",
        category: "general",
        content: resolved.content.trim(),
        trigger: "always_on",
        priority: "normal",
        byteSize: Buffer.byteLength(resolved.content, "utf8"),
        tags: ["claude-code", "global"],
        toolReferencesRewritten: [],
        provenance: makeProv("user", globalClaudeMdPath, globalClaudeMd),
      });
    }

    // 2. Global rules
    const globalRulesDir = join(claudeDir, "rules");
    for (const file of await listDirSafe(globalRulesDir)) {
      if (!file.endsWith(".md")) continue;
      const fullPath = join(globalRulesDir, file);
      const raw = await readTextIfExists(fullPath);
      if (raw === null) continue;
      const fm = parseFrontmatter(raw);
      globalPreferences.push({
        id: `claude-global-rule-${toSlug(file.replace(/\.md$/, ""))}`,
        title: file.replace(/\.md$/, ""),
        category: "general",
        content: fm.body.trim(),
        trigger: "always_on",
        priority: "normal",
        byteSize: Buffer.byteLength(fm.body, "utf8"),
        tags: ["claude-code", "rule"],
        toolReferencesRewritten: [],
        provenance: makeProv("user", fullPath, raw),
      });
    }

    // Helper for scanning skills/, commands/, agents/ at user or project scope
    const scanSkillsDir = async (
      dir: string,
      scope: "user" | "project",
      projectRef?: string,
    ): Promise<void> => {
      for (const folder of await listDirSafe(dir)) {
        const skillDir = join(dir, folder);
        const skillMdPath = join(skillDir, "SKILL.md");
        const raw = await readTextIfExists(skillMdPath);
        if (raw === null) continue;

        const fm = parseFrontmatter(raw);
        const slug = toSlug(
          typeof fm.data.name === "string" && fm.data.name.length > 0 ? fm.data.name : folder,
        );
        let description = typeof fm.data.description === "string" ? fm.data.description.trim() : "";
        if (!fm.hasFrontmatter || description.length === 0) {
          description = extractFirstParagraph(fm.body) || `Imported Claude skill '${slug}'.`;
          warnings.push({
            code: "MISSING_FRONTMATTER_SYNTHESIZED",
            severity: "info",
            itemId: `skill-${scope}-${slug}`,
            message: `Synthesized missing frontmatter/description for skill '${slug}'.`,
          });
        }

        const supportingFiles = await collectSupportingFiles(skillDir);
        const rewritten = rewriteClaudePlaceholders(fm.body.trim());

        skillsAndWorkflows.push({
          id: `skill-${scope}-${slug}`,
          slug,
          name: slug,
          kind: "skill",
          scope,
          projectRef,
          description,
          instructions: rewritten.content,
          argumentPlaceholders: rewritten.placeholders,
          triggerPatterns: [],
          supportingFiles,
          provenance: makeProv(scope, skillMdPath, raw, projectRef),
        });
      }
    };

    const scanCommandsDir = async (
      dir: string,
      scope: "user" | "project",
      projectRef?: string,
    ): Promise<void> => {
      for (const file of await listDirSafe(dir)) {
        if (!file.endsWith(".md")) continue;
        const fullPath = join(dir, file);
        const raw = await readTextIfExists(fullPath);
        if (raw === null) continue;

        const fm = parseFrontmatter(raw);
        const slug = toSlug(file.replace(/\.md$/, ""));
        const description =
          typeof fm.data.description === "string" && fm.data.description.trim().length > 0
            ? fm.data.description.trim()
            : extractFirstParagraph(fm.body) || `Imported Claude command '/${slug}'.`;
        const rewritten = rewriteClaudePlaceholders(fm.body.trim());

        skillsAndWorkflows.push({
          id: `command-${scope}-${slug}`,
          slug,
          name: slug,
          kind: "slash-command",
          scope,
          projectRef,
          description,
          instructions: rewritten.content,
          argumentPlaceholders: rewritten.placeholders,
          triggerPatterns: [`/${slug}`],
          supportingFiles: [],
          provenance: makeProv(scope, fullPath, raw, projectRef),
        });
      }
    };

    const scanAgentsDir = async (
      dir: string,
      scope: "user" | "project",
      projectRef?: string,
    ): Promise<void> => {
      for (const file of await listDirSafe(dir)) {
        if (!file.endsWith(".md")) continue;
        const fullPath = join(dir, file);
        const raw = await readTextIfExists(fullPath);
        if (raw === null) continue;

        const fm = parseFrontmatter(raw);
        const rawName =
          typeof fm.data.name === "string" && fm.data.name.trim().length > 0
            ? fm.data.name.trim()
            : file.replace(/\.md$/, "");
        const slug = toSlug(rawName);
        const description =
          typeof fm.data.description === "string" && fm.data.description.trim().length > 0
            ? fm.data.description.trim()
            : extractFirstParagraph(fm.body) || `Imported Claude subagent '${slug}'.`;
        const toolGrants = mapClaudeTools(fm.data.tools);
        const agentId = `agent-${scope}-${slug}`;

        if (toolGrants.unmappedTools.length > 0) {
          warnings.push({
            code: "UNMAPPED_TOOL_GRANT",
            severity: "warn",
            itemId: agentId,
            message: `Subagent '${slug}' had unmapped Claude tools: ${toolGrants.unmappedTools.join(", ")}`,
          });
        }

        subagents.push({
          id: agentId,
          slug,
          name: rawName,
          scope,
          projectRef,
          description,
          systemPrompt: fm.body.trim(),
          role: "subagent",
          toolGrants,
          sourceModelHint: typeof fm.data.model === "string" ? fm.data.model : undefined,
          provenance: makeProv(scope, fullPath, raw, projectRef),
        });
      }
    };

    await scanSkillsDir(join(claudeDir, "skills"), "user");
    await scanCommandsDir(join(claudeDir, "commands"), "user");
    await scanAgentsDir(join(claudeDir, "agents"), "user");

    // 3. ~/.claude.json user MCP servers + known project paths
    const claudeJsonRaw = await readTextIfExists(claudeJsonPath);
    const knownProjects = new Map<string, string>();
    if (claudeJsonRaw !== null) {
      totalBytesScanned += Buffer.byteLength(claudeJsonRaw, "utf8");
      try {
        const parsed = JSON.parse(claudeJsonRaw) as Record<string, unknown>;
        if (
          parsed.mcpServers &&
          typeof parsed.mcpServers === "object" &&
          !Array.isArray(parsed.mcpServers)
        ) {
          const mcpResult = normalizeMcpServers(
            parsed.mcpServers as Record<string, unknown>,
            {
              sourceSystem: "claude-code",
              sourceScope: "user",
              sourcePath: claudeJsonPath,
              extractedAt: now,
              parserVersion: PARSER_VERSION,
            },
            "user",
          );
          mcpServers.push(...mcpResult.servers);
          warnings.push(...mcpResult.warnings);
        }
        if (parsed.projects && typeof parsed.projects === "object") {
          for (const projPath of Object.keys(parsed.projects as Record<string, unknown>)) {
            knownProjects.set(encodeClaudeProjectPath(projPath), projPath);
          }
        }
      } catch {
        // Ignore malformed ~/.claude.json
      }
    }

    // 4. ~/.claude/settings.json unconvertible hooks/permissions + plugins
    const globalSettingsPath = join(claudeDir, "settings.json");
    const globalSettingsRaw = await readTextIfExists(globalSettingsPath);
    if (globalSettingsRaw !== null) {
      try {
        const settings = JSON.parse(globalSettingsRaw) as Record<string, unknown>;
        if (settings.hooks) {
          unconvertibleItems.push({
            sourceSystem: "claude-code",
            kind: "claude-hooks",
            identifier: globalSettingsPath,
            reason: "Claude Code hook events and tool names differ from Antigravity hooks.json.",
            suggestedAlternative:
              "Recreate lifecycle hooks manually in ~/.gemini/config/hooks.json.",
            provenance: makeProv("user", globalSettingsPath, globalSettingsRaw),
          });
        }
        if (settings.permissions) {
          unconvertibleItems.push({
            sourceSystem: "claude-code",
            kind: "claude-permissions",
            identifier: globalSettingsPath,
            reason: "Claude Code permission allow/deny rules (e.g. Bash(...)) are tool-specific.",
            provenance: makeProv("user", globalSettingsPath, globalSettingsRaw),
          });
        }
      } catch {
        // Ignore malformed settings.json
      }
    }

    const pluginsDir = join(claudeDir, "plugins");
    if ((await listDirSafe(pluginsDir)).length > 0) {
      unconvertibleItems.push({
        sourceSystem: "claude-code",
        kind: "claude-plugins",
        identifier: pluginsDir,
        reason: "Claude Code plugins use a separate native importer in Antigravity.",
        suggestedAlternative: "Run `agy plugin import claude`.",
        provenance: makeProv("user", pluginsDir, pluginsDir),
      });
    }

    // 5. Auto-Memory (~/.claude/projects/<encoded>/memory/)
    const projectsRoot = join(claudeDir, "projects");
    for (const encodedDir of await listDirSafe(projectsRoot)) {
      const memoryDir = join(projectsRoot, encodedDir, "memory");
      if (!(await pathExists(memoryDir))) continue;
      const resolvedProjPath = knownProjects.get(encodedDir);
      const isTargetProject =
        options.workspaceRoot !== undefined && resolvedProjPath === options.workspaceRoot;
      const factScope: "user" | "project" = isTargetProject ? "project" : "user";

      for (const file of await listDirSafe(memoryDir)) {
        if (!file.endsWith(".md") || file === "MEMORY.md") continue;
        const fullPath = join(memoryDir, file);
        const raw = await readTextIfExists(fullPath);
        if (raw === null) continue;
        const fm = parseFrontmatter(raw);
        const rawType = typeof fm.data.type === "string" ? fm.data.type : "";
        const kind: EpisodicFact["kind"] =
          rawType === "user"
            ? "user-profile"
            : rawType === "feedback"
              ? "feedback"
              : rawType === "project"
                ? "project-fact"
                : rawType === "reference"
                  ? "reference"
                  : "project-fact";
        const title =
          typeof fm.data.name === "string" && fm.data.name.length > 0
            ? fm.data.name
            : file.replace(/\.md$/, "");

        episodicFacts.push({
          id: `automem-${toSlug(encodedDir)}-${toSlug(file.replace(/\.md$/, ""))}`,
          kind,
          scope: factScope,
          projectRef: resolvedProjPath ?? encodedDir,
          title,
          statement: fm.body.trim(),
          confidence: 1,
          recency: { observedAt: now },
          tags: ["claude-auto-memory", rawType || "memory"],
          entities: [],
          relations: [],
          distilled: false,
          provenance: makeProv(factScope, fullPath, raw, resolvedProjPath ?? encodedDir),
        });
      }
    }

    // 6. Workspace-level project context
    if (options.workspaceRoot) {
      const ws = options.workspaceRoot;
      const projectName = basename(ws);
      const instructions: ProjectInstruction[] = [];

      const rootClaudeMdPath = join(ws, "CLAUDE.md");
      const rootClaudeMd = await readTextIfExists(rootClaudeMdPath);
      if (rootClaudeMd !== null) {
        const resolved = await resolveClaudeImports(rootClaudeMd, ws, {
          homeDir: home,
        });
        for (const warnMsg of resolved.warnings) {
          warnings.push({
            code: "UNRESOLVED_RELATIVE_PATH",
            severity: "warn",
            message: warnMsg,
          });
        }
        instructions.push({
          id: `proj-${toSlug(projectName)}-claude-md`,
          slug: `${toSlug(projectName)}-instructions`,
          title: `${projectName} CLAUDE.md`,
          content: resolved.content.trim(),
          trigger: "always_on",
          globs: [],
          importedPaths: resolved.importedPaths,
          isLocalOnly: false,
          byteSize: Buffer.byteLength(resolved.content, "utf8"),
          provenance: makeProv("project", rootClaudeMdPath, rootClaudeMd, ws),
        });
      }

      const dotClaudeMdPath = join(ws, ".claude", "CLAUDE.md");
      const dotClaudeMd = await readTextIfExists(dotClaudeMdPath);
      if (dotClaudeMd !== null) {
        const resolved = await resolveClaudeImports(dotClaudeMd, dirname(dotClaudeMdPath), {
          homeDir: home,
        });
        instructions.push({
          id: `proj-${toSlug(projectName)}-dot-claude-md`,
          slug: `${toSlug(projectName)}-claude-dir`,
          title: `${projectName} .claude/CLAUDE.md`,
          content: resolved.content.trim(),
          trigger: "always_on",
          globs: [],
          importedPaths: resolved.importedPaths,
          isLocalOnly: false,
          byteSize: Buffer.byteLength(resolved.content, "utf8"),
          provenance: makeProv("project", dotClaudeMdPath, dotClaudeMd, ws),
        });
      }

      const localMdPath = join(ws, "CLAUDE.local.md");
      const localMd = await readTextIfExists(localMdPath);
      if (localMd !== null) {
        instructions.push({
          id: `proj-${toSlug(projectName)}-local-md`,
          slug: `${toSlug(projectName)}-local`,
          title: `${projectName} CLAUDE.local.md`,
          content: localMd.trim(),
          trigger: "always_on",
          globs: [],
          importedPaths: [],
          isLocalOnly: true,
          byteSize: Buffer.byteLength(localMd, "utf8"),
          provenance: makeProv("project", localMdPath, localMd, ws),
        });
      }

      const wsRulesDir = join(ws, ".claude", "rules");
      for (const file of await listDirSafe(wsRulesDir)) {
        if (!file.endsWith(".md")) continue;
        const fullPath = join(wsRulesDir, file);
        const raw = await readTextIfExists(fullPath);
        if (raw === null) continue;
        const fm = parseFrontmatter(raw);
        const slug = toSlug(file.replace(/\.md$/, ""));
        const globs = Array.isArray(fm.data.paths)
          ? fm.data.paths
          : typeof fm.data.paths === "string" && fm.data.paths.length > 0
            ? [fm.data.paths]
            : [];
        instructions.push({
          id: `proj-rule-${slug}`,
          slug,
          title: file.replace(/\.md$/, ""),
          description: typeof fm.data.description === "string" ? fm.data.description : undefined,
          content: fm.body.trim(),
          trigger: globs.length > 0 ? "glob" : "always_on",
          globs,
          importedPaths: [],
          isLocalOnly: false,
          byteSize: Buffer.byteLength(fm.body, "utf8"),
          provenance: makeProv("project", fullPath, raw, ws),
        });
      }

      if (instructions.length > 0) {
        projectContexts.push({
          id: `proj-${toSlug(projectName)}`,
          projectName,
          workspaceRoot: ws,
          instructions,
          referenceDocs: [],
          provenance: makeProv("project", ws, ws, ws),
        });
      }

      await scanSkillsDir(join(ws, ".claude", "skills"), "project", ws);
      await scanCommandsDir(join(ws, ".claude", "commands"), "project", ws);
      await scanAgentsDir(join(ws, ".claude", "agents"), "project", ws);

      const wsMcpPath = join(ws, ".mcp.json");
      const wsMcpRaw = await readTextIfExists(wsMcpPath);
      if (wsMcpRaw !== null) {
        totalBytesScanned += Buffer.byteLength(wsMcpRaw, "utf8");
        try {
          const parsed = JSON.parse(wsMcpRaw) as Record<string, unknown>;
          if (
            parsed.mcpServers &&
            typeof parsed.mcpServers === "object" &&
            !Array.isArray(parsed.mcpServers)
          ) {
            const mcpResult = normalizeMcpServers(
              parsed.mcpServers as Record<string, unknown>,
              {
                sourceSystem: "claude-code",
                sourceScope: "project",
                sourcePath: wsMcpPath,
                projectId: ws,
                extractedAt: now,
                parserVersion: PARSER_VERSION,
              },
              "project",
              ws,
            );
            mcpServers.push(...mcpResult.servers);
            warnings.push(...mcpResult.warnings);
          }
        } catch {
          // Ignore malformed .mcp.json
        }
      }
    }

    const totalItems =
      globalPreferences.length +
      projectContexts.length +
      skillsAndWorkflows.length +
      subagents.length +
      mcpServers.length +
      episodicFacts.length;

    return {
      schemaVersion: "1.0.0",
      bundleId: randomUUID(),
      createdAt: now,
      generator: { name: "agent-memory-bridge", version: PARSER_VERSION },
      sourcesScanned: [
        {
          sourceSystem: "claude-code",
          location: options.workspaceRoot ? `${claudeDir} + ${options.workspaceRoot}` : claudeDir,
          scannedAt: now,
          itemCount: totalItems,
        },
      ],
      globalPreferences,
      projectContexts,
      skillsAndWorkflows,
      subagents,
      mcpServers,
      episodicFacts,
      warnings,
      unconvertibleItems,
      redactions: [],
      stats: {
        totalItems,
        countsByType: {
          globalPreferences: globalPreferences.length,
          projectContexts: projectContexts.length,
          skillsAndWorkflows: skillsAndWorkflows.length,
          subagents: subagents.length,
          mcpServers: mcpServers.length,
          episodicFacts: episodicFacts.length,
          unconvertibleItems: unconvertibleItems.length,
        },
        totalBytesScanned,
        durationMs: Date.now() - startedAt,
      },
    };
  }
}
