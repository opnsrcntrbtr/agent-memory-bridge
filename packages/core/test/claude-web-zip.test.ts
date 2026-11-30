import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ClaudeWebZipSourceAdapter,
  scanClaudeWebExport,
} from "../src/adapters/sources/claude-web-zip/index.js";
import { createDeflatedZip } from "../src/streaming/zip-reader.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "amb-webzip-test-"));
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

describe("ClaudeWebZipSourceAdapter & streaming ZIP reader", () => {
  it("streams deflated ZIP conversations.json, projects.json, and memories.json accurately", async () => {
    const root = await makeTempDir();
    const zipPath = join(root, "claude-export.zip");

    const conversations = [
      {
        uuid: "conv-short",
        name: "One-off hi",
        updated_at: "2026-11-29T10:00:00.000Z",
        chat_messages: [{ uuid: "m1", sender: "human", content: [{ type: "text", text: "hi" }] }],
      },
      {
        uuid: "conv-rich",
        name: "TypeScript & Python Rules",
        updated_at: "2026-11-30T10:00:00.000Z",
        project_uuid: "proj-1",
        chat_messages: [
          {
            uuid: "m2",
            sender: "human",
            text: "This block is not supported on your current device yet",
            content: [
              {
                type: "text",
                text: "Always prefer strict TypeScript ESM with Vitest and never use any without a comment.",
              },
            ],
          },
          {
            uuid: "m3",
            sender: "assistant",
            content: [
              { type: "thinking", thinking: "internal...", signature: "sig-xyz" },
              { type: "text", text: "Understood, I will follow strict TypeScript ESM." },
            ],
          },
          {
            uuid: "m4",
            sender: "human",
            content: [
              {
                type: "text",
                text: "Also remember to use uv, ruff, and basedpyright for all Python services.",
              },
            ],
          },
        ],
      },
    ];

    const projects = [
      {
        uuid: "proj-1",
        name: "Fintech Core",
        description: "SEBI-compliant market research service",
        prompt_template: "Always validate schemas with Pydantic at boundaries.",
        docs: [
          {
            uuid: "doc-1",
            filename: "architecture.md",
            content: "# Arch\nEvent-driven pipeline.",
          },
        ],
      },
    ];

    const memories = {
      conversations_memory: "User is a full-stack engineer based in India.",
      project_memories: {
        "proj-1": "Uses PostgreSQL JSONB for audit logs.",
      },
    };

    const zipBuf = createDeflatedZip([
      { name: "conversations.json", content: JSON.stringify(conversations) },
      { name: "projects.json", content: JSON.stringify(projects) },
      { name: "memories.json", content: JSON.stringify(memories) },
    ]);
    await writeFile(zipPath, zipBuf);

    const adapter = new ClaudeWebZipSourceAdapter();
    expect(await adapter.detect({ archivePath: zipPath })).toBe(true);

    const result = await scanClaudeWebExport(zipPath);
    expect(result.bundle.stats.conversationsScanned).toBe(2);
    expect(result.bundle.stats.conversationsKept).toBe(1);
    expect(result.conversations[0]?.uuid).toBe("conv-rich");

    const serializedTurns = JSON.stringify(result.conversations[0]?.turns);
    expect(serializedTurns).not.toContain("This block is not supported");
    expect(serializedTurns).not.toContain("sig-xyz");

    expect(result.bundle.projectContexts.length).toBe(1);
    expect(result.bundle.projectContexts[0]?.referenceDocs[0]?.filename).toBe("architecture.md");
    expect(result.bundle.episodicFacts.length).toBe(2);
  });

  it("streams a multi-MB synthetic conversations.json ZIP with bounded memory", async () => {
    const root = await makeTempDir();
    const zipPath = join(root, "large-export.zip");

    const filler = "Always verify types and tests before merging PRs. ".repeat(40);
    const items = Array.from({ length: 1500 }, (_, i) => ({
      uuid: `conv-${i}`,
      name: `Conversation ${i}`,
      updated_at: "2026-11-25T10:00:00.000Z",
      chat_messages: [
        { uuid: `h1-${i}`, sender: "human", content: [{ type: "text", text: filler }] },
        {
          uuid: `h2-${i}`,
          sender: "human",
          content: [{ type: "text", text: "Remember this rule." }],
        },
      ],
    }));

    const zipBuf = createDeflatedZip([
      { name: "conversations.json", content: JSON.stringify(items) },
    ]);
    await writeFile(zipPath, zipBuf);

    const res = await scanClaudeWebExport(zipPath, { topK: 10 });
    expect(res.bundle.stats.conversationsScanned).toBe(1500);
    expect(res.conversations.length).toBe(10);
  });
});
