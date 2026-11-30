import { z } from "zod";
import { IsoDateTimeSchema, ScopeSchema, Sha256Schema, SourceSystemSchema } from "./primitives.js";

export const ProvenanceSchema = z.object({
  sourceSystem: SourceSystemSchema,
  sourceScope: ScopeSchema,
  /** Absolute/workspace-relative file path or archive entry (e.g. "conversations.json#<uuid>") */
  sourcePath: z.string().optional(),
  conversationId: z.string().optional(),
  messageId: z.string().optional(),
  /** Claude Web project UUID or encoded project directory key */
  projectId: z.string().optional(),
  extractedAt: IsoDateTimeSchema,
  sourceModifiedAt: IsoDateTimeSchema.optional(),
  /** Deterministic hash of normalized source payload for idempotent re-runs */
  contentHash: Sha256Schema,
  parserVersion: z.string().min(1),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;
