import type { EpisodicFact } from "@agent-memory-bridge/ir";

export interface Mem0ExportItem {
  external_id: string;
  user_id: string;
  messages: Array<{ role: "user"; content: string }>;
  metadata: {
    kind: string;
    scope: string;
    title: string;
    tags: string[];
    sourceSystem: string;
    confidence: number;
  };
}

/** Export `EpisodicFact[]` into an offline Mem0-compatible batch JSON payload. */
export function exportMem0BatchJson(facts: EpisodicFact[], userId = "default-user"): string {
  const items: Mem0ExportItem[] = facts.map((fact) => ({
    external_id: fact.id,
    user_id: userId,
    messages: [
      {
        role: "user",
        content: `${fact.title}: ${fact.statement}`,
      },
    ],
    metadata: {
      kind: fact.kind,
      scope: fact.scope,
      title: fact.title,
      tags: fact.tags,
      sourceSystem: fact.provenance.sourceSystem,
      confidence: fact.confidence,
    },
  }));

  return `${JSON.stringify({ items }, null, 2)}\n`;
}
