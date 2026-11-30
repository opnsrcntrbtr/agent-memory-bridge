import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EpisodicFact } from "@agent-memory-bridge/ir";
import { afterEach, describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  buildMcpMemoryServerEntry,
  exportMcpMemoryGraphJsonl,
} from "../src/adapters/targets/memory-store/mcp-server-memory.js";
import { exportMem0BatchJson } from "../src/adapters/targets/memory-store/mem0-exporter.js";
import { renderMemoryIndexMarkdown } from "../src/adapters/targets/memory-store/memory-bank.js";
import { distillConversations } from "../src/distill/pipeline.js";
import type { DistillCompletionResult, DistillProvider } from "../src/distill/providers.js";
import { sha256 } from "../src/safety/hash.js";
import type { NormalizedConversation } from "../src/streaming/prefilter.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "amb-distill-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("distill pipeline & persistent memory exporters", () => {
  it("redacts secrets before remote LLM egress, enforces maxCostUsd, and resumes from checkpoints", async () => {
    const root = await makeTempDir();
    const stateDir = join(root, ".agent-memory-bridge");
    const fakeSecret = ["sk", "ant", "api03", "FakeSecretValue1234567890ABCD"].join("-");

    const conversations: NormalizedConversation[] = [
      {
        uuid: "conv-1",
        title: "Tooling prefs",
        updatedAt: "2026-11-30T10:00:00.000Z",
        humanTurnCount: 2,
        humanCharCount: 200,
        score: 2.5,
        turns: [
          {
            sender: "human",
            text: `Use the Bash tool and update CLAUDE.md. My key is ${fakeSecret}`,
          },
          { sender: "human", text: "Always run vitest before committing." },
        ],
      },
      {
        uuid: "conv-2",
        title: "Database prefs",
        updatedAt: "2026-11-29T10:00:00.000Z",
        humanTurnCount: 2,
        humanCharCount: 180,
        score: 2.0,
        turns: [
          { sender: "human", text: "Use PostgreSQL JSONB for audit logs." },
          { sender: "human", text: "Never use SELECT * in production." },
        ],
      },
    ];

    const seenPrompts: string[] = [];
    const mockRemoteProvider: DistillProvider = {
      name: "mock-cloud",
      model: "gpt-4o-mini",
      isLocal: false,
      estimateTokens: (t) => Math.ceil(t.length / 4),
      async completeStructured<T>(
        prompt: string,
        schema: z.ZodType<T, z.ZodTypeDef, unknown>,
      ): Promise<DistillCompletionResult<T>> {
        seenPrompts.push(prompt);
        const payload = {
          preferences: [
            {
              title: "Shell & Rules",
              category: "tooling",
              content: "Use the Bash tool and check CLAUDE.md.",
              sourceConversationId: "conv-1",
            },
          ],
          facts: [
            {
              title: "Postgres Audit",
              kind: "decision",
              statement: "Settled on PostgreSQL JSONB for audit logs.",
              confidence: 0.9,
              tags: ["postgres"],
              sourceConversationId: "conv-2",
            },
          ],
        };
        return {
          data: schema.parse(payload),
          inputTokens: 100_000, // ~ $0.015 per batch at gpt-4o-mini rates
          outputTokens: 10_000, // ~ $0.006 => total ~$0.021 per batch
        };
      },
    };

    // Force 1 conversation per batch (maxBatchTokens: 1) and cap at $0.015 so batch 0 runs ($0.021) and batch 1 stops on budget
    const run1 = await distillConversations(conversations, {
      provider: mockRemoteProvider,
      stateDir,
      archiveHash: sha256("zip-v1"),
      maxBatchTokens: 1,
      maxCostUsd: 0.015,
    });

    expect(run1.completedBatches).toBe(1);
    expect(run1.totalBatches).toBe(2);
    expect(run1.stoppedOnBudget).toBe(true);
    expect(seenPrompts[0]).not.toContain(fakeSecret);
    expect(seenPrompts[0]).toContain("<REDACTED:ANTHROPIC_KEY>");

    // Tool references rewritten
    expect(run1.preferences[0]?.content).toContain("shell (run_command)");
    expect(run1.preferences[0]?.content).toContain("workspace rules");

    // Resume with higher budget -> batch 0 comes from checkpoint, only batch 1 hits provider
    const run2 = await distillConversations(conversations, {
      provider: mockRemoteProvider,
      stateDir,
      archiveHash: sha256("zip-v1"),
      maxBatchTokens: 1,
      maxCostUsd: 1.0,
    });

    expect(run2.completedBatches).toBe(2);
    expect(run2.stoppedOnBudget).toBe(false);
    expect(seenPrompts.length).toBe(2); // 1 from run1 + 1 from run2 (batch 0 cached!)

    const cpFile = await readFile(
      join(stateDir, "cache", "distill", sha256("zip-v1").replace(/^sha256:/, ""), "batch-0.json"),
      "utf8",
    );
    expect(JSON.parse(cpFile).batchIndex).toBe(0);
  });

  it("exports MEMORY.md (<=200 lines / <=12KB), @modelcontextprotocol/server-memory JSONL, and Mem0 batch JSON", () => {
    const now = "2026-11-30T10:00:00.000Z";
    const facts: EpisodicFact[] = [
      {
        id: "fact-1",
        kind: "preference",
        scope: "user",
        title: "Python Stack",
        statement: "Uses uv, ruff, and basedpyright.",
        confidence: 1,
        recency: { observedAt: now },
        tags: ["python"],
        entities: [
          {
            name: "Ian_Preferences",
            entityType: "preference",
            observations: ["Uses uv, ruff, and basedpyright."],
          },
        ],
        relations: [
          {
            from: "Ian_Preferences",
            to: "Python_Projects",
            relationType: "applies_to",
          },
        ],
        distilled: false,
        provenance: {
          sourceSystem: "claude-code",
          sourceScope: "user",
          extractedAt: now,
          contentHash: sha256("fact-1"),
          parserVersion: "0.1.0",
        },
      },
    ];

    const md = renderMemoryIndexMarkdown(facts);
    expect(md.split("\n").length).toBeLessThanOrEqual(200);
    expect(Buffer.byteLength(md, "utf8")).toBeLessThanOrEqual(12_000);
    expect(md).toContain("Python Stack");

    const graphJsonl = exportMcpMemoryGraphJsonl(facts);
    const lines = graphJsonl
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { type: string });
    expect(lines.map((l) => l.type)).toEqual(["entity", "relation"]);

    const serverCfg = buildMcpMemoryServerEntry("/tmp/mcp-graph.jsonl");
    expect(serverCfg.args).toEqual(["-y", "@modelcontextprotocol/server-memory"]);
    expect(serverCfg.env.MEMORY_FILE_PATH).toBe("/tmp/mcp-graph.jsonl");

    const mem0 = JSON.parse(exportMem0BatchJson(facts, "ian")) as {
      items: Array<{ external_id: string; user_id: string }>;
    };
    expect(mem0.items[0]?.external_id).toBe("fact-1");
    expect(mem0.items[0]?.user_id).toBe("ian");
  });
});
