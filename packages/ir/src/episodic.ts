import { z } from "zod";
import { IsoDateTimeSchema } from "./primitives.js";
import { ProvenanceSchema } from "./provenance.js";

export const KnowledgeEntitySchema = z.object({
  name: z.string().min(1),
  entityType: z.string().min(1),
  observations: z.array(z.string().min(1)).min(1),
});
export type KnowledgeEntity = z.infer<typeof KnowledgeEntitySchema>;

export const KnowledgeRelationSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  relationType: z.string().min(1),
});
export type KnowledgeRelation = z.infer<typeof KnowledgeRelationSchema>;

export const EpisodicFactSchema = z.object({
  id: z.string().min(1),
  kind: z.enum([
    "user-profile",
    "feedback",
    "decision",
    "project-fact",
    "reference",
    "preference",
    "entity-relation",
  ]),
  scope: z.enum(["user", "project"]),
  projectRef: z.string().optional(),
  title: z.string().min(1),
  statement: z.string().min(1),
  /** 1.0 for explicit human-authored memory files; <1.0 for LLM-distilled facts */
  confidence: z.number().min(0).max(1),
  recency: z.object({
    observedAt: IsoDateTimeSchema.optional(),
    lastConfirmedAt: IsoDateTimeSchema.optional(),
    decayScore: z.number().min(0).max(1).optional(),
  }),
  tags: z.array(z.string()).default([]),
  /** Optional graph projection for @modelcontextprotocol/server-memory export */
  entities: z.array(KnowledgeEntitySchema).default([]),
  relations: z.array(KnowledgeRelationSchema).default([]),
  distilled: z.boolean().default(false),
  /** Points to an older EpisodicFact.id resolved during contradiction deduplication */
  supersedesId: z.string().optional(),
  provenance: ProvenanceSchema,
});
export type EpisodicFact = z.infer<typeof EpisodicFactSchema>;
