import type { EpisodicFact } from "@agent-memory-bridge/ir";

interface McpEntityRecord {
  type: "entity";
  name: string;
  entityType: string;
  observations: string[];
}

interface McpRelationRecord {
  type: "relation";
  from: string;
  to: string;
  relationType: string;
}

/**
 * Export `EpisodicFact[]` into the official `@modelcontextprotocol/server-memory`
 * knowledge graph JSONL format (`entity` and `relation` records).
 */
export function exportMcpMemoryGraphJsonl(facts: EpisodicFact[]): string {
  const entities = new Map<string, McpEntityRecord>();
  const relations: McpRelationRecord[] = [];

  for (const fact of facts) {
    if (fact.entities.length > 0) {
      for (const ent of fact.entities) {
        const existing = entities.get(ent.name);
        if (existing) {
          for (const obs of ent.observations) {
            if (!existing.observations.includes(obs)) {
              existing.observations.push(obs);
            }
          }
        } else {
          entities.set(ent.name, {
            type: "entity",
            name: ent.name,
            entityType: ent.entityType,
            observations: [...ent.observations],
          });
        }
      }
      for (const rel of fact.relations) {
        relations.push({
          type: "relation",
          from: rel.from,
          to: rel.to,
          relationType: rel.relationType,
        });
      }
    } else {
      const entityName = fact.projectRef
        ? `Project_${fact.projectRef.replace(/[^A-Za-z0-9_-]+/g, "_")}`
        : `User_${fact.kind.replace(/[^A-Za-z0-9_-]+/g, "_")}`;
      const existing = entities.get(entityName);
      const obs = `${fact.title}: ${fact.statement}`;
      if (existing) {
        if (!existing.observations.includes(obs)) {
          existing.observations.push(obs);
        }
      } else {
        entities.set(entityName, {
          type: "entity",
          name: entityName,
          entityType: fact.kind,
          observations: [obs],
        });
      }
    }
  }

  const lines = [
    ...[...entities.values()].map((e) => JSON.stringify(e)),
    ...relations.map((r) => JSON.stringify(r)),
  ];
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

/** Build the Antigravity `mcp_config.json` entry for `@modelcontextprotocol/server-memory`. */
export function buildMcpMemoryServerEntry(graphFilePath: string): {
  command: string;
  args: string[];
  env: Record<string, string>;
} {
  return {
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
    env: {
      MEMORY_FILE_PATH: graphFilePath,
    },
  };
}
