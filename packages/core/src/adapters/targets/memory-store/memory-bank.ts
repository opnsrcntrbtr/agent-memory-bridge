import { join } from "node:path";
import type { EpisodicFact } from "@agent-memory-bridge/ir";
import { sha256 } from "../../../safety/hash.js";
import type { PlannedFileOp } from "../../types.js";

const MAX_MEMORY_MD_LINES = 200;
const MAX_MEMORY_MD_BYTES = 12_000;

/**
 * Render `MEMORY.md` summary index strictly capped at <= 200 lines and <= 12,000 bytes.
 */
export function renderMemoryIndexMarkdown(facts: EpisodicFact[]): string {
  const lines: string[] = [
    "# AgentMemoryBridge — Persistent Memory Index",
    "",
    `Total facts: ${facts.length}. Full machine-readable store: \`memories.jsonl\`.`,
    "",
  ];

  const grouped = new Map<string, EpisodicFact[]>();
  for (const fact of facts) {
    const key = `${fact.scope}:${fact.kind}`;
    const list = grouped.get(key) ?? [];
    list.push(fact);
    grouped.set(key, list);
  }

  for (const [groupKey, groupFacts] of grouped.entries()) {
    const header = `## ${groupKey}`;
    if (lines.length + 2 > MAX_MEMORY_MD_LINES) break;
    lines.push(header, "");

    for (const fact of groupFacts) {
      const compactStatement = fact.statement.replace(/\s+/g, " ").trim();
      const snippet =
        compactStatement.length > 160 ? `${compactStatement.slice(0, 157)}...` : compactStatement;
      const entry = `- **${fact.title}**: ${snippet}`;
      const candidate = [...lines, entry].join("\n");
      if (
        lines.length + 1 >= MAX_MEMORY_MD_LINES - 1 ||
        Buffer.byteLength(candidate, "utf8") >= MAX_MEMORY_MD_BYTES - 80
      ) {
        lines.push("- _(truncated; see memories.jsonl for full archive)_");
        return `${lines.join("\n")}\n`;
      }
      lines.push(entry);
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

/** Build planned file operations for `memories.jsonl` + `MEMORY.md`. */
export function buildMemoryBankOps(
  facts: EpisodicFact[],
  memoryDir: string,
  isVcsTracked = false,
): PlannedFileOp[] {
  const jsonl = `${facts.map((f) => JSON.stringify(f)).join("\n")}${facts.length > 0 ? "\n" : ""}`;
  const md = renderMemoryIndexMarkdown(facts);

  return [
    {
      targetPath: join(memoryDir, "memories.jsonl"),
      content: jsonl,
      sourceRef: "amb:memory-bank-jsonl",
      sourceHash: sha256(jsonl),
      isVcsTracked,
    },
    {
      targetPath: join(memoryDir, "MEMORY.md"),
      content: md,
      sourceRef: "amb:memory-bank-index",
      sourceHash: sha256(md),
      isVcsTracked,
    },
  ];
}
