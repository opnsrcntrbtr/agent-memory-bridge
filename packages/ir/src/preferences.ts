import { z } from "zod";
import { ProvenanceSchema } from "./provenance.js";

export const ToolRewriteNoteSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  line: z.number().int().positive().optional(),
});
export type ToolRewriteNote = z.infer<typeof ToolRewriteNoteSchema>;

export const GlobalPreferenceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: z.enum([
    "coding-style",
    "communication",
    "workflow",
    "tooling",
    "safety",
    "domain",
    "general",
  ]),
  /** Normalized Markdown instruction body */
  content: z.string().min(1),
  trigger: z.enum(["always_on", "model_decision", "manual"]).default("always_on"),
  priority: z.enum(["critical", "normal", "low"]).default("normal"),
  /** UTF-8 byte length; checked against target caps (e.g. Antigravity 24 KB rule limit) */
  byteSize: z.number().int().nonnegative(),
  tags: z.array(z.string()).default([]),
  toolReferencesRewritten: z.array(ToolRewriteNoteSchema).default([]),
  provenance: ProvenanceSchema,
});
export type GlobalPreference = z.infer<typeof GlobalPreferenceSchema>;
