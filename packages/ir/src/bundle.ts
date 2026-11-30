import { z } from "zod";
import { EpisodicFactSchema } from "./episodic.js";
import { McpServerConfigSchema } from "./mcp.js";
import { GlobalPreferenceSchema } from "./preferences.js";
import { IsoDateTimeSchema, SourceSystemSchema } from "./primitives.js";
import { ProjectContextSchema } from "./project.js";
import { ProvenanceSchema } from "./provenance.js";
import { SkillOrWorkflowSchema } from "./skills.js";
import { SubagentDefinitionSchema } from "./subagents.js";

export const MigrationWarningSchema = z.object({
  code: z.enum([
    "RULE_EXCEEDS_24KB",
    "LEGACY_SSE_MCP",
    "UNMAPPED_TOOL_GRANT",
    "NAME_COLLISION_PREFIXED",
    "MISSING_FRONTMATTER_SYNTHESIZED",
    "UNRESOLVED_RELATIVE_PATH",
    "SECRET_REDACTED",
    "TOOL_REFERENCE_REWRITTEN",
    "BUDGET_THRESHOLD_EXCEEDED",
  ]),
  severity: z.enum(["info", "warn", "error"]),
  message: z.string().min(1),
  itemId: z.string().optional(),
  remediation: z.string().optional(),
  provenance: ProvenanceSchema.optional(),
});
export type MigrationWarning = z.infer<typeof MigrationWarningSchema>;

export const UnconvertibleItemSchema = z.object({
  sourceSystem: SourceSystemSchema,
  kind: z.string().min(1),
  identifier: z.string().min(1),
  reason: z.string().min(1),
  suggestedAlternative: z.string().optional(),
  provenance: ProvenanceSchema,
});
export type UnconvertibleItem = z.infer<typeof UnconvertibleItemSchema>;

export const RedactionRecordSchema = z.object({
  itemId: z.string().min(1),
  field: z.string().min(1),
  detector: z.enum(["regex", "entropy"]),
  ruleName: z.string().min(1),
  count: z.number().int().positive(),
});
export type RedactionRecord = z.infer<typeof RedactionRecordSchema>;

export const MigrationBundleSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  bundleId: z.string().uuid(),
  createdAt: IsoDateTimeSchema,
  generator: z.object({
    name: z.literal("agent-memory-bridge"),
    version: z.string().min(1),
  }),
  sourcesScanned: z.array(
    z.object({
      sourceSystem: SourceSystemSchema,
      location: z.string().min(1),
      scannedAt: IsoDateTimeSchema,
      itemCount: z.number().int().nonnegative(),
    }),
  ),
  globalPreferences: z.array(GlobalPreferenceSchema).default([]),
  projectContexts: z.array(ProjectContextSchema).default([]),
  skillsAndWorkflows: z.array(SkillOrWorkflowSchema).default([]),
  subagents: z.array(SubagentDefinitionSchema).default([]),
  mcpServers: z.array(McpServerConfigSchema).default([]),
  episodicFacts: z.array(EpisodicFactSchema).default([]),
  warnings: z.array(MigrationWarningSchema).default([]),
  unconvertibleItems: z.array(UnconvertibleItemSchema).default([]),
  redactions: z.array(RedactionRecordSchema).default([]),
  stats: z.object({
    totalItems: z.number().int().nonnegative(),
    countsByType: z.object({
      globalPreferences: z.number().int().nonnegative(),
      projectContexts: z.number().int().nonnegative(),
      skillsAndWorkflows: z.number().int().nonnegative(),
      subagents: z.number().int().nonnegative(),
      mcpServers: z.number().int().nonnegative(),
      episodicFacts: z.number().int().nonnegative(),
      unconvertibleItems: z.number().int().nonnegative(),
    }),
    totalBytesScanned: z.number().int().nonnegative(),
    conversationsScanned: z.number().int().nonnegative().optional(),
    conversationsKept: z.number().int().nonnegative().optional(),
    distillationTokensUsed: z.number().int().nonnegative().optional(),
    distillationCostUsd: z.number().nonnegative().optional(),
    durationMs: z.number().int().nonnegative(),
  }),
});
export type MigrationBundle = z.infer<typeof MigrationBundleSchema>;
