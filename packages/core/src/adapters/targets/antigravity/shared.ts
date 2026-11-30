import { join } from "node:path";
import type {
  EnvValue,
  McpServerConfig,
  MigrationWarning,
  SkillOrWorkflow,
  SubagentDefinition,
} from "@agent-memory-bridge/ir";
import { serializeFrontmatter } from "../../../parsers/frontmatter.js";
import { normalizeAntigravityGlobs } from "../../../parsers/globs.js";
import { splitMarkdownByBytes } from "../../../parsers/markdown.js";
import { sha256 } from "../../../safety/hash.js";
import type { PlannedFileOp } from "../../types.js";

export const ANTIGRAVITY_RULE_SAFE_BYTES = 22_000;

export const BUILT_IN_ANTIGRAVITY_AGENTS = new Set([
  "self",
  "browser",
  "research",
  "deepagent",
  "review-agent",
]);

export function mapCanonicalToolsToAntigravity(grant: SubagentDefinition["toolGrants"]): string[] {
  if (grant.mode === "all") {
    return ["read_file", "edit_file", "write_file", "run_command", "manage_task", "search_web"];
  }
  const mapped = new Set<string>();
  for (const tool of grant.canonicalTools) {
    switch (tool) {
      case "file_read":
        mapped.add("read_file");
        break;
      case "file_edit":
        mapped.add("edit_file");
        break;
      case "file_write":
        mapped.add("write_file");
        break;
      case "shell_exec":
        mapped.add("run_command");
        break;
      case "task_manage":
        mapped.add("manage_task");
        break;
      case "web_search":
      case "web_fetch":
        mapped.add("search_web");
        break;
      default:
        break;
    }
  }
  if (mapped.size === 0) {
    return ["read_file"];
  }
  return [...mapped];
}

export interface RuleInput {
  id: string;
  slug: string;
  title: string;
  content: string;
  trigger: "always_on" | "glob" | "model_decision" | "manual";
  description?: string;
  globs?: string[];
  sourceRef: string;
  sourceHash: string;
}

export function emitAntigravityRuleOps(
  rulesDir: string,
  rules: RuleInput[],
  isVcsTracked: boolean,
  prefix = "",
): { ops: PlannedFileOp[]; warnings: MigrationWarning[] } {
  const ops: PlannedFileOp[] = [];
  const warnings: MigrationWarning[] = [];

  for (const rule of rules) {
    const chunks = splitMarkdownByBytes(rule.content, ANTIGRAVITY_RULE_SAFE_BYTES);
    if (chunks.length > 1) {
      warnings.push({
        code: "RULE_EXCEEDS_24KB",
        severity: "warn",
        itemId: rule.id,
        message: `Rule '${rule.title}' exceeded 22 KB safe threshold and was split into ${chunks.length} parts to avoid Antigravity's 24 KB truncation cap.`,
      });
    }

    for (let idx = 0; idx < chunks.length; idx++) {
      const chunk = chunks[idx] ?? "";
      const partSuffix = chunks.length > 1 ? `-part-${idx + 1}` : "";
      const fileName = `${prefix}${rule.slug}${partSuffix}.md`;

      const fmData: Record<string, string | boolean | string[] | undefined> = {
        trigger: rule.trigger,
      };
      if (rule.trigger === "model_decision" && rule.description) {
        fmData.description = rule.description;
      }
      if (rule.trigger === "glob" && rule.globs && rule.globs.length > 0) {
        fmData.globs = normalizeAntigravityGlobs(rule.globs);
      }

      const rendered = serializeFrontmatter(fmData, chunk);
      ops.push({
        targetPath: join(rulesDir, fileName),
        content: rendered,
        sourceRef: rule.sourceRef,
        sourceHash: rule.sourceHash,
        isVcsTracked,
      });
    }
  }

  return { ops, warnings };
}

export function emitAntigravitySkillOps(
  skillsDir: string,
  skills: SkillOrWorkflow[],
  isVcsTracked: boolean,
  prefix = "",
): PlannedFileOp[] {
  const ops: PlannedFileOp[] = [];

  for (const skill of skills) {
    const folderSlug = `${prefix}${skill.slug}`;
    const skillRoot = join(skillsDir, folderSlug);
    const body = serializeFrontmatter(
      {
        name: folderSlug,
        description: skill.description,
      },
      skill.instructions,
    );

    ops.push({
      targetPath: join(skillRoot, "SKILL.md"),
      content: body,
      sourceRef: skill.provenance.sourcePath ?? skill.id,
      sourceHash: skill.provenance.contentHash,
      isVcsTracked,
    });

    for (const file of skill.supportingFiles) {
      ops.push({
        targetPath: join(skillRoot, file.relativePath),
        content: file.content,
        encoding: file.encoding,
        mode: file.executable ? 0o755 : 0o644,
        sourceRef: `${skill.provenance.sourcePath ?? skill.id}:${file.relativePath}`,
        sourceHash: file.contentHash,
        isVcsTracked,
      });
    }
  }

  return ops;
}

export function emitAntigravityAgentOps(
  agentsDir: string,
  agents: SubagentDefinition[],
  isVcsTracked: boolean,
  prefix = "",
): { ops: PlannedFileOp[]; warnings: MigrationWarning[] } {
  const ops: PlannedFileOp[] = [];
  const warnings: MigrationWarning[] = [];

  for (const agent of agents) {
    let finalSlug = `${prefix}${agent.slug}`;
    if (BUILT_IN_ANTIGRAVITY_AGENTS.has(finalSlug)) {
      finalSlug = `claude-${finalSlug}`;
      warnings.push({
        code: "NAME_COLLISION_PREFIXED",
        severity: "info",
        itemId: agent.id,
        message: `Subagent '${agent.slug}' collided with built-in Antigravity agent; renamed to '${finalSlug}'.`,
      });
    }

    const rendered = serializeFrontmatter(
      {
        name: finalSlug,
        description: agent.description,
        subagent: true,
        mainAgent: false,
        tools: mapCanonicalToolsToAntigravity(agent.toolGrants),
      },
      agent.systemPrompt,
    );

    ops.push({
      targetPath: join(agentsDir, `${finalSlug}.md`),
      content: rendered,
      sourceRef: agent.provenance.sourcePath ?? agent.id,
      sourceHash: agent.provenance.contentHash,
      isVcsTracked,
    });
  }

  return { ops, warnings };
}

function renderEnvValue(val: EnvValue): { text: string; secret: boolean } {
  switch (val.kind) {
    case "env-passthrough":
      return { text: `\${${val.varName}}`, secret: false };
    case "variable-ref":
      return { text: val.template, secret: false };
    case "literal":
      return { text: val.value, secret: val.isSecretSuspected };
  }
}

export interface AntigravityMcpBuildResult {
  configJson: string;
  containsLocalSecrets: boolean;
  warnings: MigrationWarning[];
  sourceHash: string;
}

export function buildAntigravityMcpConfig(
  servers: McpServerConfig[],
  options: { bridgeLegacySse?: boolean } = {},
): AntigravityMcpBuildResult {
  const mcpServers: Record<string, Record<string, unknown>> = {};
  const warnings: MigrationWarning[] = [];
  let containsLocalSecrets = false;

  for (const server of servers) {
    const entry: Record<string, unknown> = {};
    if (server.disabled) entry.disabled = true;

    if (server.transport.kind === "stdio") {
      entry.command = server.transport.command;
      if (server.transport.args.length > 0) {
        entry.args = server.transport.args;
      }
      if (server.transport.cwd) {
        entry.cwd = server.transport.cwd;
        if (!server.transport.cwdResolved) {
          warnings.push({
            code: "UNRESOLVED_RELATIVE_PATH",
            severity: "warn",
            itemId: server.id,
            message: `MCP server '${server.name}' has a relative cwd ('${server.transport.cwd}'); Antigravity requires an absolute cwd.`,
          });
        }
      }
      const envOut: Record<string, string> = {};
      for (const [k, v] of Object.entries(server.transport.env)) {
        // Drop redundant stdio env passthroughs ("X": "${X}")
        if (v.kind === "env-passthrough" && v.varName === k) continue;
        const rendered = renderEnvValue(v);
        if (rendered.secret) containsLocalSecrets = true;
        envOut[k] = rendered.text;
      }
      if (Object.keys(envOut).length > 0) entry.env = envOut;
    } else if (server.transport.kind === "streamable-http") {
      entry.url = server.transport.url;
      const headersOut: Record<string, string> = {};
      for (const [k, v] of Object.entries(server.transport.headers)) {
        const rendered = renderEnvValue(v);
        if (rendered.secret) containsLocalSecrets = true;
        headersOut[k] = rendered.text;
      }
      if (Object.keys(headersOut).length > 0) entry.headers = headersOut;
    } else if (server.transport.kind === "legacy-sse") {
      if (!options.bridgeLegacySse) {
        warnings.push({
          code: "LEGACY_SSE_MCP",
          severity: "warn",
          itemId: server.id,
          message: `Skipped legacy SSE MCP server '${server.name}' (${server.transport.url}); pass --bridge-sse to wrap with 'npx -y mcp-remote'.`,
        });
        continue;
      }
      entry.command = server.transport.suggestedBridgeCommand[0];
      entry.args = server.transport.suggestedBridgeCommand.slice(1);
    }

    if (server.variables.length > 0) {
      entry.variables = server.variables.map((v) => ({
        name: v.name,
        title: v.title,
        description: v.description,
      }));
    }

    mcpServers[server.name] = entry;
  }

  const configJson = `${JSON.stringify({ mcpServers }, null, 2)}\n`;
  return {
    configJson,
    containsLocalSecrets,
    warnings,
    sourceHash: sha256(configJson),
  };
}
