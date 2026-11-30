import { randomUUID } from "node:crypto";
import { basename, join } from "node:path";
import type { MigrationBundle, MigrationWarning } from "@agent-memory-bridge/ir";
import { sha256 } from "../../../safety/hash.js";
import type {
  EmitOptions,
  MigrationPlan,
  PlannedFileOp,
  TargetAdapter,
  TargetCapabilityMatrix,
} from "../../types.js";
import {
  type RuleInput,
  buildAntigravityMcpConfig,
  emitAntigravityAgentOps,
  emitAntigravityRuleOps,
  emitAntigravitySkillOps,
} from "../antigravity/shared.js";

export interface AntigravityPluginEmitOptions extends EmitOptions {
  bridgeLegacySse?: boolean;
}

export class AntigravityPluginTargetAdapter implements TargetAdapter {
  readonly id = "antigravity-plugin";
  readonly capabilities: TargetCapabilityMatrix = {
    supportsRules: true,
    supportsGlobRules: true,
    supportsSkills: true,
    supportsSubagents: true,
    supportsMcpStdio: true,
    supportsMcpStreamableHttp: true,
    supportsMcpLegacySse: false,
    maxRuleFileBytes: 24_000,
  };

  async plan(
    bundle: MigrationBundle,
    options: AntigravityPluginEmitOptions,
  ): Promise<MigrationPlan> {
    const pluginDir = options.targetRoot;
    const pluginName = basename(pluginDir);
    const isVcsTracked = options.isVcsTracked ?? false;
    const ops: PlannedFileOp[] = [];
    const warnings: MigrationWarning[] = [...bundle.warnings];

    const pluginManifest = `${JSON.stringify(
      {
        name: pluginName,
        displayName: "Imported Claude Settings",
        version: "1.0.0",
        description:
          "Rules, skills, subagents, and MCP servers migrated from Claude by AgentMemoryBridge.",
      },
      null,
      2,
    )}\n`;

    ops.push({
      targetPath: join(pluginDir, "plugin.json"),
      content: pluginManifest,
      sourceRef: "amb:plugin-manifest",
      sourceHash: sha256(pluginManifest),
      isVcsTracked,
    });

    // 1. Global preferences -> plugin rules/
    const ruleInputs: RuleInput[] = bundle.globalPreferences.map((pref) => ({
      id: pref.id,
      slug: pref.id.replace(/^claude-/, ""),
      title: pref.title,
      content: pref.content,
      trigger: pref.trigger,
      sourceRef: pref.provenance.sourcePath ?? pref.id,
      sourceHash: pref.provenance.contentHash,
    }));

    // Include user-scoped episodic facts as a concise memory rule
    const userFacts = bundle.episodicFacts.filter((f) => f.scope === "user");
    if (userFacts.length > 0) {
      const memoryBody = [
        "# Imported Claude Memories",
        "",
        ...userFacts.map((f) => `- **${f.title}** (${f.kind}): ${f.statement}`),
      ].join("\n");
      ruleInputs.push({
        id: "imported-memories",
        slug: "imported-memories",
        title: "Imported Claude Memories",
        content: memoryBody,
        trigger: "always_on",
        sourceRef: "claude-auto-memory",
        sourceHash: sha256(memoryBody),
      });
    }

    const ruleRes = emitAntigravityRuleOps(join(pluginDir, "rules"), ruleInputs, isVcsTracked);
    ops.push(...ruleRes.ops);
    warnings.push(...ruleRes.warnings);

    // 2. User-scoped skills & slash commands -> plugin skills/
    const userSkills = bundle.skillsAndWorkflows.filter((s) => s.scope === "user");
    ops.push(...emitAntigravitySkillOps(join(pluginDir, "skills"), userSkills, isVcsTracked));

    // 3. User-scoped subagents -> plugin agents/
    const userAgents = bundle.subagents.filter((a) => a.scope === "user");
    const agentRes = emitAntigravityAgentOps(join(pluginDir, "agents"), userAgents, isVcsTracked);
    ops.push(...agentRes.ops);
    warnings.push(...agentRes.warnings);

    // 4. User-scoped MCP servers -> plugin mcp_config.json (chmod 0600)
    const userMcps = bundle.mcpServers.filter((m) => m.scope === "user");
    if (userMcps.length > 0) {
      const mcpRes = buildAntigravityMcpConfig(userMcps, {
        bridgeLegacySse: options.bridgeLegacySse,
      });
      warnings.push(...mcpRes.warnings);
      ops.push({
        targetPath: join(pluginDir, "mcp_config.json"),
        content: mcpRes.configJson,
        mode: 0o600,
        sourceRef: "amb:mcp-config",
        sourceHash: mcpRes.sourceHash,
        isVcsTracked,
        containsLocalSecrets: mcpRes.containsLocalSecrets,
      });
    }

    return {
      planId: randomUUID(),
      createdAt: new Date().toISOString(),
      targetSystem: this.id,
      operations: ops,
      warnings,
      unconvertibleItems: bundle.unconvertibleItems,
    };
  }
}
