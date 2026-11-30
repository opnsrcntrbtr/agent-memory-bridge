import { describe, expect, it } from "vitest";
import {
  EnvValueSchema,
  McpTransportSchema,
  MigrationBundleSchema,
  Sha256Schema,
  SlugSchema,
} from "../src/index.js";

const VALID_SHA = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = "2026-11-30T09:00:00.000Z";

const baseProvenance = {
  sourceSystem: "claude-code" as const,
  sourceScope: "user" as const,
  sourcePath: "~/.claude/CLAUDE.md",
  extractedAt: NOW,
  contentHash: VALID_SHA,
  parserVersion: "0.1.0",
};

describe("@agent-memory-bridge/ir", () => {
  it("parses a complete MigrationBundle", () => {
    const bundle = {
      schemaVersion: "1.0.0" as const,
      bundleId: "550e8400-e29b-41d4-a716-446655440000",
      createdAt: NOW,
      generator: {
        name: "agent-memory-bridge" as const,
        version: "0.1.0",
      },
      sourcesScanned: [
        {
          sourceSystem: "claude-code" as const,
          location: "~/.claude",
          scannedAt: NOW,
          itemCount: 3,
        },
      ],
      globalPreferences: [
        {
          id: "pref-1",
          title: "TypeScript strict ESM",
          category: "coding-style" as const,
          content: "Always use strict TypeScript with ESM.",
          byteSize: 38,
          provenance: baseProvenance,
        },
      ],
      projectContexts: [
        {
          id: "proj-1",
          projectName: "sample-app",
          workspaceRoot: "/tmp/sample-app",
          instructions: [
            {
              id: "inst-1",
              slug: "typescript-rules",
              title: "TypeScript Rules",
              content: "Prefer Vitest over Jest.",
              trigger: "glob" as const,
              globs: ["**/*.ts", "**/*.tsx"],
              byteSize: 24,
              provenance: {
                ...baseProvenance,
                sourceScope: "project" as const,
              },
            },
          ],
          provenance: {
            ...baseProvenance,
            sourceScope: "project" as const,
          },
        },
      ],
      skillsAndWorkflows: [
        {
          id: "skill-1",
          slug: "review-pr",
          name: "review-pr",
          kind: "slash-command" as const,
          scope: "user" as const,
          description: "Review a pull request for correctness.",
          instructions: "Check tests and types.",
          provenance: baseProvenance,
        },
      ],
      subagents: [
        {
          id: "agent-1",
          slug: "code-reviewer",
          name: "code-reviewer",
          scope: "user" as const,
          description: "Reviews diffs.",
          systemPrompt: "Be concise.",
          toolGrants: {
            mode: "explicit" as const,
            canonicalTools: ["file_read" as const, "shell_exec" as const],
            rawSourceTools: ["Read", "Bash"],
            unmappedTools: [],
          },
          provenance: baseProvenance,
        },
      ],
      mcpServers: [
        {
          id: "mcp-1",
          name: "github",
          scope: "user" as const,
          transport: {
            kind: "streamable-http" as const,
            url: "https://api.githubcopilot.com/mcp/",
            headers: {
              Authorization: {
                kind: "variable-ref" as const,
                template: "Bearer ${GITHUB_TOKEN}",
                varNames: ["GITHUB_TOKEN"],
              },
            },
          },
          variables: [
            {
              name: "GITHUB_TOKEN",
              title: "GitHub Token",
              description: "Personal access token",
              required: true,
            },
          ],
          provenance: baseProvenance,
        },
      ],
      episodicFacts: [
        {
          id: "fact-1",
          kind: "preference" as const,
          scope: "user" as const,
          title: "Package Manager",
          statement: "Uses uv for Python projects.",
          confidence: 1,
          recency: { observedAt: NOW },
          entities: [
            {
              name: "User_Preferences",
              entityType: "preference",
              observations: ["Uses uv for Python projects."],
            },
          ],
          provenance: baseProvenance,
        },
      ],
      stats: {
        totalItems: 6,
        countsByType: {
          globalPreferences: 1,
          projectContexts: 1,
          skillsAndWorkflows: 1,
          subagents: 1,
          mcpServers: 1,
          episodicFacts: 1,
          unconvertibleItems: 0,
        },
        totalBytesScanned: 1024,
        durationMs: 12,
      },
    };

    const parsed = MigrationBundleSchema.parse(bundle);
    expect(parsed.schemaVersion).toBe("1.0.0");
    expect(parsed.globalPreferences[0]?.trigger).toBe("always_on");
    expect(parsed.subagents[0]?.role).toBe("subagent");
  });

  it("rejects invalid slugs and sha256 strings", () => {
    expect(SlugSchema.safeParse("valid-slug_1").success).toBe(true);
    expect(SlugSchema.safeParse("Invalid Slug!").success).toBe(false);
    expect(SlugSchema.safeParse("-leading-dash").success).toBe(false);

    expect(Sha256Schema.safeParse(VALID_SHA).success).toBe(true);
    expect(Sha256Schema.safeParse("sha256:short").success).toBe(false);
  });

  it("validates EnvValue and McpTransport discriminated unions", () => {
    expect(
      EnvValueSchema.parse({
        kind: "env-passthrough",
        varName: "PATH",
      }),
    ).toEqual({ kind: "env-passthrough", varName: "PATH" });

    const sse = McpTransportSchema.parse({
      kind: "legacy-sse",
      url: "https://example.com/sse",
      suggestedBridgeCommand: ["npx", "-y", "mcp-remote", "https://example.com/sse"],
    });
    expect(sse.kind).toBe("legacy-sse");
    if (sse.kind === "legacy-sse") {
      expect(sse.requiresStdioBridge).toBe(true);
    }
  });
});
