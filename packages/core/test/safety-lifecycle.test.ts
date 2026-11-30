import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { MigrationPlan } from "../src/adapters/types.js";
import { sha256 } from "../src/safety/hash.js";
import { applyPlan, rollbackRun } from "../src/safety/rollback.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "amb-safety-test-"));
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

describe("safety lifecycle (applyPlan + idempotency + rollback)", () => {
  it("supports dry-run, idempotent re-runs, user-edit protection, and byte-exact rollback", async () => {
    const root = await makeTempDir();
    const stateDir = join(root, ".agent-memory-bridge");
    const targetA = join(root, "target", "rule-a.md");
    const targetB = join(root, "target", "existing.md");

    // Pre-existing file to test backup + restore
    await import("node:fs/promises").then((fs) =>
      fs.mkdir(join(root, "target"), { recursive: true }),
    );
    await writeFile(targetB, "original-b\n", "utf8");

    const plan: MigrationPlan = {
      planId: "plan-1",
      createdAt: "2026-11-30T09:00:00.000Z",
      targetSystem: "antigravity-workspace",
      warnings: [],
      unconvertibleItems: [],
      operations: [
        {
          targetPath: targetA,
          content: "# Rule A\nUse strict TS.\n",
          sourceRef: "~/.claude/CLAUDE.md",
          sourceHash: sha256("source-a-v1"),
          isVcsTracked: true,
        },
        {
          targetPath: targetB,
          content: "# Updated B\n",
          sourceRef: "~/.claude/rules/b.md",
          sourceHash: sha256("source-b-v1"),
          isVcsTracked: true,
        },
      ],
    };

    // 1. Dry-run mutates nothing
    const dryResult = await applyPlan(plan, { stateDir, dryRun: true });
    expect(dryResult.manifestPath).toBeNull();
    await expect(readFile(targetA, "utf8")).rejects.toThrow();
    expect(await readFile(targetB, "utf8")).toBe("original-b\n");

    // 2. Real apply (overwrite conflict on pre-existing targetB)
    const run1 = await applyPlan(plan, { stateDir, onConflict: "overwrite" });
    expect(run1.manifestPath).not.toBeNull();
    expect(await readFile(targetA, "utf8")).toBe("# Rule A\nUse strict TS.\n");
    expect(await readFile(targetB, "utf8")).toBe("# Updated B\n");

    // 3. Second run with same sources is a complete noop
    const run2 = await applyPlan(plan, { stateDir });
    expect(run2.outcomes.every((o) => o.decision === "noop")).toBe(true);
    expect(run2.outcomes.every((o) => o.action === "skip")).toBe(true);

    // 4. User edits targetA after migration -> rollback refuses to clobber targetA, restores targetB
    await writeFile(targetA, "# Rule A\nUser custom edit!\n", "utf8");
    const rb1 = await rollbackRun(stateDir, run1.runId);
    expect(rb1.abortedOnUserEdit).toBe(true);
    expect(await readFile(targetA, "utf8")).toBe("# Rule A\nUser custom edit!\n");
    expect(await readFile(targetB, "utf8")).toBe("original-b\n");

    // 5. Force rollback cleans up targetA
    const rb2 = await rollbackRun(stateDir, run1.runId, { force: true });
    expect(rb2.abortedOnUserEdit).toBe(false);
    await expect(readFile(targetA, "utf8")).rejects.toThrow();
  });
});
