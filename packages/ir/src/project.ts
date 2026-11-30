import { z } from "zod";
import { RuleTriggerSchema, SlugSchema } from "./primitives.js";
import { ProvenanceSchema } from "./provenance.js";

export const ProjectInstructionSchema = z.object({
  id: z.string().min(1),
  slug: SlugSchema,
  title: z.string().min(1),
  description: z.string().optional(),
  content: z.string().min(1),
  trigger: RuleTriggerSchema.default("always_on"),
  /** Normalized glob patterns (flattened, brace-expanded, workspace-prefixed on target) */
  globs: z.array(z.string()).default([]),
  /** Resolved @path imports from CLAUDE.md */
  importedPaths: z.array(z.string()).default([]),
  /** True for gitignored local overrides like CLAUDE.local.md */
  isLocalOnly: z.boolean().default(false),
  byteSize: z.number().int().nonnegative(),
  provenance: ProvenanceSchema,
});
export type ProjectInstruction = z.infer<typeof ProjectInstructionSchema>;

export const ProjectReferenceDocSchema = z.object({
  id: z.string().min(1),
  filename: z.string().min(1),
  mimeType: z.string().optional(),
  content: z.string(),
  byteSize: z.number().int().nonnegative(),
  provenance: ProvenanceSchema,
});
export type ProjectReferenceDoc = z.infer<typeof ProjectReferenceDocSchema>;

export const ProjectContextSchema = z.object({
  id: z.string().min(1),
  projectName: z.string().min(1),
  /** Local repo root if known; omitted for Claude Web Projects */
  workspaceRoot: z.string().optional(),
  description: z.string().optional(),
  instructions: z.array(ProjectInstructionSchema).default([]),
  referenceDocs: z.array(ProjectReferenceDocSchema).default([]),
  provenance: ProvenanceSchema,
});
export type ProjectContext = z.infer<typeof ProjectContextSchema>;
