import { cp, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyPlan,
  generateUnifiedDiff,
  planAntigravityMigration,
  rollbackRun,
  scanAllSources,
} from "../src/index.js";

const FIXTURES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures");

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "amb-e2e-test-"));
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

describe("Antigravity E2E migration lifecycle", () => {
  it("migrates Claude Code + Desktop into Antigravity plugin & workspace, stays idempotent, and rolls back cleanly", async () => {
    const root = await makeTempDir();
    const homeDir = join(root, "home");
    const workspaceRoot = join(root, "workspace");
    const desktopDir = join(root, "desktop");
    const stateDir = join(homeDir, ".agent-memory-bridge");

    await cp(join(FIXTURES_ROOT, "claude-code", "global"), join(homeDir, ".claude"), {
      recursive: true,
    });
    await rename(join(homeDir, ".claude", ".claude.json"), join(homeDir, ".claude.json"));
    await cp(join(FIXTURES_ROOT, "claude-code", "project"), workspaceRoot, {
      recursive: true,
    });
    await cp(join(FIXTURES_ROOT, "claude-desktop"), desktopDir, {
      recursive: true,
    });

    const bundle = await scanAllSources({
      homeDir,
      workspaceRoot,
      claudeDesktopDir: desktopDir,
    });
    expect(bundle.sourcesScanned.length).toBe(2);

    const plan = await planAntigravityMigration(bundle, {
      scope: "all",
      homeDir,
      workspaceRoot,
      bridgeLegacySse: true,
    });

    // 1. Dry-run mutates nothing
    const dryRes = await applyPlan(plan, { stateDir, dryRun: true });
    expect(dryRes.manifestPath).toBeNull();
    const pluginJsonPath = join(
      homeDir,
      ".gemini",
      "config",
      "plugins",
      "imported-claude",
      "plugin.json",
    );
    await expect(readFile(pluginJsonPath, "utf8")).rejects.toThrow();

    // 2. Real apply
    const run1 = await applyPlan(plan, { stateDir, dryRun: false });
    expect(run1.manifestPath).not.toBeNull();

    const pluginJson = JSON.parse(await readFile(pluginJsonPath, "utf8")) as {
      name: string;
    };
    expect(pluginJson.name).toBe("imported-claude");

    const mcpConfigPath = join(
      homeDir,
      ".gemini",
      "config",
      "plugins",
      "imported-claude",
      "mcp_config.json",
    );
    const mcpConfig = JSON.parse(await readFile(mcpConfigPath, "utf8")) as {
      mcpServers: Record<
        string,
        { command?: string; args?: string[]; env?: Record<string, string> }
      >;
    };
    // Stdio passthrough NODE_ENV dropped
    expect(mcpConfig.mcpServers["filesystem-local"]?.env).toBeUndefined();
    // Legacy SSE bridged via mcp-remote
    expect(mcpConfig.mcpServers["legacy-sse-tool"]?.command).toBe("npx");
    expect(mcpConfig.mcpServers["legacy-sse-tool"]?.args).toEqual([
      "-y",
      "mcp-remote",
      "https://legacy.example.invalid/sse",
    ]);
    // Claude Desktop server included
    expect(mcpConfig.mcpServers["sqlite-notes"]?.command).toBe("uvx");

    // Oversized rule (>25 KB) split into parts each <= 24,000 bytes
    const part1Path = join(
      workspaceRoot,
      ".agents",
      "rules",
      "imported-claude-oversized-rule-part-1.md",
    );
    const part2Path = join(
      workspaceRoot,
      ".agents",
      "rules",
      "imported-claude-oversized-rule-part-2.md",
    );
    const part1 = await readFile(part1Path, "utf8");
    const part2 = await readFile(part2Path, "utf8");
    expect(Buffer.byteLength(part1, "utf8")).toBeLessThanOrEqual(24_000);
    expect(Buffer.byteLength(part2, "utf8")).toBeLessThanOrEqual(24_000);

    // Normalized globs in workspace rule
    const tsRulePath = join(workspaceRoot, ".agents", "rules", "imported-claude-typescript.md");
    const tsRule = await readFile(tsRulePath, "utf8");
    expect(tsRule).toContain("trigger: glob");
    expect(tsRule).toContain("**/src/**/*.ts, **/src/**/*.tsx, **/test/**/*.ts");

    // 3. Re-running is 100% noop
    const run2 = await applyPlan(plan, { stateDir, dryRun: false });
    expect(run2.outcomes.every((o) => o.decision === "noop")).toBe(true);

    // 4. Unified diff masks synthetic secrets
    const fakeToken = ["sk", "ant", "api03", "FakeSecretValue1234567890ABCD"].join("-");
    const diffOut = generateUnifiedDiff("mcp.json", null, `token=${fakeToken}`);
    expect(diffOut).not.toContain(fakeToken);
    expect(diffOut).toContain("<REDACTED:ANTHROPIC_KEY>");

    // 5. Rollback deletes all created files
    const rb = await rollbackRun(stateDir, "latest");
    expect(rb.abortedOnUserEdit).toBe(false);
    await expect(readFile(pluginJsonPath, "utf8")).rejects.toThrow();
    await expect(readFile(part1Path, "utf8")).rejects.toThrow();
  });
});
