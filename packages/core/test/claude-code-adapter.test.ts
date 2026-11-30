import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ClaudeCodeSourceAdapter } from "../src/adapters/sources/claude-code/index.js";

const FIXTURES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../fixtures/claude-code",
);

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "amb-cc-test-"));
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

describe("ClaudeCodeSourceAdapter", () => {
  it("scans global, project, skill, command, agent, auto-memory, and MCP fixtures", async () => {
    const root = await makeTempDir();
    const homeDir = join(root, "home");
    const workspaceRoot = join(root, "workspace");

    await cp(join(FIXTURES_DIR, "global"), join(homeDir, ".claude"), {
      recursive: true,
    });
    // Move .claude.json to homeDir root as real Claude Code places it
    const { rename } = await import("node:fs/promises");
    await rename(join(homeDir, ".claude", ".claude.json"), join(homeDir, ".claude.json"));

    await cp(join(FIXTURES_DIR, "project"), workspaceRoot, { recursive: true });
    await cp(
      join(FIXTURES_DIR, "auto-memory"),
      join(homeDir, ".claude", "projects", "-tmp-sample-proj", "memory"),
      { recursive: true },
    );

    const adapter = new ClaudeCodeSourceAdapter();
    expect(await adapter.detect({ homeDir, workspaceRoot })).toBe(true);

    const bundle = await adapter.scan({ homeDir, workspaceRoot });

    // 1. Global CLAUDE.md
    expect(bundle.globalPreferences.length).toBeGreaterThanOrEqual(1);

    // 2. Project CLAUDE.md expanded @./docs/arch.md
    const proj = bundle.projectContexts[0];
    expect(proj).toBeDefined();
    const claudeMdInst = proj?.instructions.find((i) => i.title.includes("CLAUDE.md"));
    expect(claudeMdInst?.importedPaths.length).toBe(1);
    expect(claudeMdInst?.content).toContain("Architecture Overview");

    // 3. .claude/rules/typescript.md paths parsed
    const tsRule = proj?.instructions.find((i) => i.slug === "typescript");
    expect(tsRule?.trigger).toBe("glob");
    expect(tsRule?.globs).toEqual(["src/**/*.{ts,tsx}", "test/**/*.ts"]);

    // 4. Skill with missing frontmatter synthesized
    const deploySkill = bundle.skillsAndWorkflows.find((s) => s.slug === "sample-deploy");
    expect(deploySkill?.description.length).toBeGreaterThan(0);
    expect(bundle.warnings.some((w) => w.code === "MISSING_FRONTMATTER_SYNTHESIZED")).toBe(true);

    // 5. Slash command placeholders rewritten
    const reviewCmd = bundle.skillsAndWorkflows.find((s) => s.slug === "review-pr");
    expect(reviewCmd?.kind).toBe("slash-command");
    expect(reviewCmd?.instructions).not.toContain("$ARGUMENTS");
    expect(reviewCmd?.instructions).not.toContain("$1");
    expect(reviewCmd?.argumentPlaceholders.length).toBe(2);

    // 6. Subagent tool grants mapped
    const reviewer = bundle.subagents.find((a) => a.slug === "code-reviewer");
    expect(reviewer?.toolGrants.canonicalTools).toEqual(
      expect.arrayContaining(["file_read", "shell_exec", "task_manage"]),
    );

    // 7. Auto-memory topic files parsed into EpisodicFact[]
    expect(bundle.episodicFacts.length).toBe(2);
    expect(bundle.episodicFacts.map((f) => f.kind)).toEqual(
      expect.arrayContaining(["user-profile", "feedback"]),
    );

    // 8. MCP servers: stdio passthrough, variable extraction, and legacy SSE warning
    const fsServer = bundle.mcpServers.find((m) => m.name === "filesystem-local");
    expect(fsServer?.transport.kind).toBe("stdio");
    if (fsServer?.transport.kind === "stdio") {
      expect(fsServer.transport.env.NODE_ENV).toEqual({
        kind: "env-passthrough",
        varName: "NODE_ENV",
      });
    }
    const remoteApi = bundle.mcpServers.find((m) => m.name === "remote-api");
    expect(remoteApi?.variables.map((v) => v.name)).toEqual(["API_TOKEN"]);
    expect(bundle.warnings.some((w) => w.code === "LEGACY_SSE_MCP")).toBe(true);
  });
});
