import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { MigrationBundle, MigrationWarning } from "@agent-memory-bridge/ir";
import type {
  EmitOptions,
  MigrationPlan,
  PlannedFileOp,
  TargetAdapter,
  TargetCapabilityMatrix,
} from "../../types.js";
import {
  type RuleInput,
  emitAntigravityAgentOps,
  emitAntigravityRuleOps,
  emitAntigravitySkillOps,
} from "../antigravity/shared.js";

export class AntigravityWorkspaceTargetAdapter implements TargetAdapter {
  readonly id = "antigravity-workspace";
  readonly capabilities: TargetCapabilityMatrix = {
    supportsRules: true,
    supportsGlobRules: true,
    supportsSkills: true,
    supportsSubagents: true,
    supportsMcpStdio: false,
    supportsMcpStreamableHttp: false,
    supportsMcpLegacySse: false,
    maxRuleFileBytes: 24_000,
  };

  async plan(bundle: MigrationBundle, options: EmitOptions): Promise<MigrationPlan> {
    const agentsRoot = join(options.targetRoot, ".agents");
    const prefix = options.namespacePrefix ?? "imported-claude-";
    const isVcsTracked = options.isVcsTracked ?? true;
    const ops: PlannedFileOp[] = [];
    const warnings: MigrationWarning[] = [];

    // 1. Project instructions -> .agents/rules/imported-claude-*.md
    const ruleInputs: RuleInput[] = [];
    for (const ctx of bundle.projectContexts) {
      for (const inst of ctx.instructions) {
        ruleInputs.push({
          id: inst.id,
          slug: inst.slug,
          title: inst.title,
          content: inst.content,
          trigger: inst.trigger,
          description: inst.description,
          globs: inst.globs,
          sourceRef: inst.provenance.sourcePath ?? inst.id,
          sourceHash: inst.provenance.contentHash,
        });
      }
    }

    const ruleRes = emitAntigravityRuleOps(
      join(agentsRoot, "rules"),
      ruleInputs,
      isVcsTracked,
      prefix,
    );
    ops.push(...ruleRes.ops);
    warnings.push(...ruleRes.warnings);

    // 2. Project-scoped skills -> .agents/skills/imported-claude-<slug>/SKILL.md
    const projectSkills = bundle.skillsAndWorkflows.filter((s) => s.scope === "project");
    ops.push(
      ...emitAntigravitySkillOps(join(agentsRoot, "skills"), projectSkills, isVcsTracked, prefix),
    );

    // 3. Project-scoped subagents -> .agents/agents/imported-claude-<slug>.md
    const projectAgents = bundle.subagents.filter((a) => a.scope === "project");
    const agentRes = emitAntigravityAgentOps(
      join(agentsRoot, "agents"),
      projectAgents,
      isVcsTracked,
      prefix,
    );
    ops.push(...agentRes.ops);
    warnings.push(...agentRes.warnings);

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
