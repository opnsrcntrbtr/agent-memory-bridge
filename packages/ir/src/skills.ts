import { z } from "zod";
import { CanonicalToolSchema, Sha256Schema, SlugSchema } from "./primitives.js";
import { ProvenanceSchema } from "./provenance.js";

export const SupportingFileSchema = z.object({
  /** Relative to skill root, e.g. "scripts/check.sh" or "references/api.md" */
  relativePath: z.string().min(1),
  kind: z.enum(["script", "reference", "example", "asset", "other"]),
  encoding: z.enum(["utf8", "base64"]).default("utf8"),
  content: z.string(),
  executable: z.boolean().default(false),
  contentHash: Sha256Schema,
});
export type SupportingFile = z.infer<typeof SupportingFileSchema>;

export const SkillOrWorkflowSchema = z.object({
  id: z.string().min(1),
  /** Kebab-case slug; must match folder name in Antigravity skills/<slug>/SKILL.md */
  slug: SlugSchema,
  name: z.string().min(1),
  kind: z.enum(["skill", "slash-command", "workflow", "prompt-template"]),
  scope: z.enum(["user", "project"]),
  projectRef: z.string().optional(),
  /** Always non-empty; synthesized from opening paragraph if source omitted frontmatter */
  description: z.string().min(1),
  instructions: z.string().min(1),
  /** Tracks $ARGUMENTS, $1, {{args}} occurrences from slash commands/prompts */
  argumentPlaceholders: z.array(z.object({ raw: z.string(), rewritten: z.boolean() })).default([]),
  triggerPatterns: z.array(z.string()).default([]),
  supportingFiles: z.array(SupportingFileSchema).default([]),
  allowedTools: z.array(CanonicalToolSchema).optional(),
  provenance: ProvenanceSchema,
});
export type SkillOrWorkflow = z.infer<typeof SkillOrWorkflowSchema>;
