import { z } from "zod";
import { CanonicalToolSchema, SlugSchema } from "./primitives.js";
import { ProvenanceSchema } from "./provenance.js";

export const SubagentDefinitionSchema = z.object({
  id: z.string().min(1),
  slug: SlugSchema,
  name: z.string().min(1),
  scope: z.enum(["user", "project"]),
  projectRef: z.string().optional(),
  description: z.string().min(1),
  systemPrompt: z.string().min(1),
  /** Maps to Antigravity `subagent: true, mainAgent: false` when "subagent" */
  role: z.enum(["subagent", "main"]).default("subagent"),
  toolGrants: z.object({
    mode: z.enum(["all", "explicit", "readonly-default"]),
    canonicalTools: z.array(CanonicalToolSchema).default([]),
    rawSourceTools: z.array(z.string()).default([]),
    unmappedTools: z.array(z.string()).default([]),
  }),
  /** Preserved for audit/other targets; dropped when emitting Antigravity agents */
  sourceModelHint: z.string().optional(),
  provenance: ProvenanceSchema,
});
export type SubagentDefinition = z.infer<typeof SubagentDefinitionSchema>;
