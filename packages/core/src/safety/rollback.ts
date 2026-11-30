import { randomBytes } from "node:crypto";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { MigrationPlan, PlannedFileOp } from "../adapters/types.js";
import { atomicWriteFile } from "./atomic-writer.js";
import { sha256 } from "./hash.js";
import {
  type ManifestOperation,
  type RunManifest,
  type ThreeWayDecision,
  classifyThreeWayState,
  listRunManifests,
  readBridgeState,
  readRunManifest,
  writeBridgeState,
  writeRunManifest,
} from "./manifest.js";
import { redactSecrets } from "./secret-scanner.js";

export type ConflictPolicy = "skip" | "overwrite" | "keep-both";

export interface ApplyPlanOptions {
  stateDir: string;
  dryRun?: boolean;
  onConflict?: ConflictPolicy;
}

export interface PlannedOperationOutcome {
  op: PlannedFileOp;
  decision: ThreeWayDecision;
  action: ManifestOperation["action"];
  writtenPath: string;
}

export interface ApplyPlanResult {
  runId: string;
  dryRun: boolean;
  manifestPath: string | null;
  outcomes: PlannedOperationOutcome[];
}

export interface RollbackOptions {
  force?: boolean;
}

export interface RollbackItemResult {
  path: string;
  status: "deleted" | "restored" | "skipped-user-edited" | "already-absent";
}

export interface RollbackResult {
  runId: string;
  items: RollbackItemResult[];
  abortedOnUserEdit: boolean;
}

async function readFileOrNull(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

function makeRunId(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${randomBytes(3).toString("hex")}`;
}

function sanitizeOpContent(op: PlannedFileOp): string {
  if (op.isVcsTracked) {
    return redactSecrets(op.content).redacted;
  }
  return op.content;
}

/**
 * Apply (or dry-run) a `MigrationPlan` using atomic writes, 3-way hash tracking,
 * automatic backups, and manifest generation.
 */
export async function applyPlan(
  plan: MigrationPlan,
  options: ApplyPlanOptions,
): Promise<ApplyPlanResult> {
  const dryRun = options.dryRun ?? false;
  const onConflict = options.onConflict ?? "skip";
  const runId = makeRunId();
  const state = await readBridgeState(options.stateDir);
  const outcomes: PlannedOperationOutcome[] = [];
  const manifestOps: ManifestOperation[] = [];
  const now = new Date().toISOString();

  for (const op of plan.operations) {
    const finalContent = sanitizeOpContent(op);
    const nextContentHash = sha256(finalContent);
    const currentContent = await readFileOrNull(op.targetPath);
    const currentFileHash = currentContent === null ? null : sha256(currentContent);
    const previousState = state.files[op.targetPath];
    const normalizedSourceHash = op.sourceHash.startsWith("sha256:")
      ? (op.sourceHash as `sha256:${string}`)
      : sha256(op.sourceHash);

    const decision = classifyThreeWayState({
      previousState,
      currentFileHash,
      nextSourceHash: normalizedSourceHash,
      nextContentHash,
    });

    if (decision === "noop" || decision === "user-modified") {
      outcomes.push({
        op,
        decision,
        action: "skip",
        writtenPath: op.targetPath,
      });
      manifestOps.push({
        path: op.targetPath,
        action: "skip",
        sourceRef: op.sourceRef,
        sourceHash: normalizedSourceHash,
        beforeHash: currentFileHash,
        afterHash: currentFileHash ?? nextContentHash,
        backupPath: null,
      });
      continue;
    }

    let action: ManifestOperation["action"] = decision === "create" ? "create" : "update";
    let writtenPath = op.targetPath;

    if (decision === "conflict") {
      if (onConflict === "skip") {
        outcomes.push({
          op,
          decision,
          action: "conflict",
          writtenPath: op.targetPath,
        });
        manifestOps.push({
          path: op.targetPath,
          action: "conflict",
          sourceRef: op.sourceRef,
          sourceHash: normalizedSourceHash,
          beforeHash: currentFileHash,
          afterHash: currentFileHash ?? nextContentHash,
          backupPath: null,
        });
        continue;
      }
      if (onConflict === "keep-both") {
        action = "keep-both";
        writtenPath = `${op.targetPath}.amb-incoming`;
      } else {
        action = "update";
      }
    }

    let backupPath: string | null = null;
    if (!dryRun) {
      if (currentContent !== null && action === "update") {
        const backupsDir = join(options.stateDir, "backups", runId);
        await mkdir(backupsDir, { recursive: true });
        const hexDigest = (currentFileHash ?? sha256(currentContent)).replace(/^sha256:/, "");
        backupPath = join(backupsDir, hexDigest);
        await atomicWriteFile(backupPath, currentContent, { mode: 0o600 });
      }

      await atomicWriteFile(writtenPath, finalContent, { mode: op.mode });
      state.files[writtenPath] = {
        sourceRef: op.sourceRef,
        sourceHash: normalizedSourceHash,
        lastWrittenHash: nextContentHash,
        managedBy: "amb",
        updatedAt: now,
      };
    }

    outcomes.push({ op, decision, action, writtenPath });
    manifestOps.push({
      path: writtenPath,
      action,
      sourceRef: op.sourceRef,
      sourceHash: normalizedSourceHash,
      beforeHash: action === "keep-both" ? null : currentFileHash,
      afterHash: nextContentHash,
      backupPath,
    });
  }

  let manifestPath: string | null = null;
  if (!dryRun) {
    const manifest: RunManifest = {
      schemaVersion: "1.0",
      runId,
      createdAt: now,
      targetSystem: plan.targetSystem,
      operations: manifestOps,
      rolledBackAt: null,
    };
    await writeBridgeState(options.stateDir, state);
    manifestPath = await writeRunManifest(options.stateDir, manifest);
  }

  return { runId, dryRun, manifestPath, outcomes };
}

/**
 * Roll back a migration run in LIFO order.
 * Verifies `currentHash === afterHash` before deleting or restoring a file
 * so post-migration user edits are never silently overwritten unless `force: true`.
 */
export async function rollbackRun(
  stateDir: string,
  runIdOrLatest: string,
  options: RollbackOptions = {},
): Promise<RollbackResult> {
  const force = options.force ?? false;
  let manifest: RunManifest;

  if (runIdOrLatest === "latest") {
    const all = await listRunManifests(stateDir);
    const active = all.find(
      (m) =>
        m.rolledBackAt === null &&
        m.operations.some((op) => op.action !== "skip" && op.action !== "conflict"),
    );
    if (!active) {
      throw new Error("No active migration manifest found to roll back.");
    }
    manifest = active;
  } else {
    manifest = await readRunManifest(stateDir, runIdOrLatest);
  }

  const state = await readBridgeState(stateDir);
  const items: RollbackItemResult[] = [];
  let abortedOnUserEdit = false;

  for (const op of [...manifest.operations].reverse()) {
    if (op.action === "skip" || op.action === "conflict") {
      continue;
    }

    const currentContent = await readFileOrNull(op.path);
    if (currentContent === null) {
      items.push({ path: op.path, status: "already-absent" });
      delete state.files[op.path];
      continue;
    }

    const currentHash = sha256(currentContent);
    if (currentHash !== op.afterHash && !force) {
      items.push({ path: op.path, status: "skipped-user-edited" });
      abortedOnUserEdit = true;
      continue;
    }

    if (op.action === "create" || op.action === "keep-both") {
      await unlink(op.path);
      delete state.files[op.path];
      items.push({ path: op.path, status: "deleted" });
    } else if (op.action === "update" && op.backupPath) {
      const backupContent = await readFile(op.backupPath, "utf8");
      await atomicWriteFile(op.path, backupContent);
      delete state.files[op.path];
      items.push({ path: op.path, status: "restored" });
    }
  }

  if (!abortedOnUserEdit) {
    manifest.rolledBackAt = new Date().toISOString();
    await writeRunManifest(stateDir, manifest);
  }
  await writeBridgeState(stateDir, state);

  return {
    runId: manifest.runId,
    items,
    abortedOnUserEdit,
  };
}
