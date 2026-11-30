import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { IsoDateTimeSchema, Sha256Schema } from "@agent-memory-bridge/ir";
import { z } from "zod";
import { atomicWriteFile } from "./atomic-writer.js";

export const ThreeWayDecisionSchema = z.enum([
  "create",
  "noop",
  "clean-update",
  "user-modified",
  "conflict",
]);
export type ThreeWayDecision = z.infer<typeof ThreeWayDecisionSchema>;

export const ManagedFileStateSchema = z.object({
  sourceRef: z.string().min(1),
  sourceHash: Sha256Schema,
  lastWrittenHash: Sha256Schema,
  managedBy: z.literal("amb"),
  updatedAt: IsoDateTimeSchema,
});
export type ManagedFileState = z.infer<typeof ManagedFileStateSchema>;

export const BridgeStateSchema = z.object({
  schemaVersion: z.literal("1.0"),
  files: z.record(z.string(), ManagedFileStateSchema).default({}),
});
export type BridgeState = z.infer<typeof BridgeStateSchema>;

export const ManifestOperationSchema = z.object({
  path: z.string().min(1),
  action: z.enum(["create", "update", "skip", "conflict", "keep-both"]),
  sourceRef: z.string().min(1),
  sourceHash: Sha256Schema,
  beforeHash: Sha256Schema.nullable(),
  afterHash: Sha256Schema,
  backupPath: z.string().nullable(),
});
export type ManifestOperation = z.infer<typeof ManifestOperationSchema>;

export const RunManifestSchema = z.object({
  schemaVersion: z.literal("1.0"),
  runId: z.string().min(1),
  createdAt: IsoDateTimeSchema,
  targetSystem: z.string().min(1),
  operations: z.array(ManifestOperationSchema),
  rolledBackAt: IsoDateTimeSchema.nullable(),
});
export type RunManifest = z.infer<typeof RunManifestSchema>;

export interface ThreeWayInput {
  previousState?: ManagedFileState;
  currentFileHash: string | null;
  nextSourceHash: string;
  nextContentHash: string;
}

/**
 * Classify how a target file should be handled on an idempotent re-run:
 * - `create`: target does not exist yet
 * - `noop`: source unchanged & target matches last written hash (or identical content)
 * - `clean-update`: source changed & target untouched by user since last run
 * - `user-modified`: source unchanged & user edited target after migration
 * - `conflict`: both source and target changed since last run (or pre-existing unmanaged file)
 */
export function classifyThreeWayState(input: ThreeWayInput): ThreeWayDecision {
  const { previousState, currentFileHash, nextSourceHash, nextContentHash } = input;

  if (currentFileHash === null) {
    return "create";
  }

  if (!previousState) {
    return currentFileHash === nextContentHash ? "noop" : "conflict";
  }

  const sourceChanged = previousState.sourceHash !== nextSourceHash;
  const userEdited = currentFileHash !== previousState.lastWrittenHash;

  if (!sourceChanged && !userEdited) {
    return currentFileHash === nextContentHash ? "noop" : "clean-update";
  }
  if (sourceChanged && !userEdited) {
    return "clean-update";
  }
  if (!sourceChanged && userEdited) {
    return "user-modified";
  }
  return "conflict";
}

export async function readBridgeState(stateDir: string): Promise<BridgeState> {
  const statePath = join(stateDir, "state.json");
  try {
    const raw = await readFile(statePath, "utf8");
    return BridgeStateSchema.parse(JSON.parse(raw));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { schemaVersion: "1.0", files: {} };
    }
    throw err;
  }
}

export async function writeBridgeState(stateDir: string, state: BridgeState): Promise<void> {
  await mkdir(stateDir, { recursive: true });
  const statePath = join(stateDir, "state.json");
  await atomicWriteFile(statePath, `${JSON.stringify(state, null, 2)}\n`, {
    mode: 0o600,
  });
}

export async function writeRunManifest(stateDir: string, manifest: RunManifest): Promise<string> {
  const manifestsDir = join(stateDir, "manifests");
  await mkdir(manifestsDir, { recursive: true });
  const manifestPath = join(manifestsDir, `${manifest.runId}.json`);
  await atomicWriteFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  return manifestPath;
}

export async function readRunManifest(stateDir: string, runId: string): Promise<RunManifest> {
  const manifestPath = join(stateDir, "manifests", `${runId}.json`);
  const raw = await readFile(manifestPath, "utf8");
  return RunManifestSchema.parse(JSON.parse(raw));
}

export async function listRunManifests(stateDir: string): Promise<RunManifest[]> {
  const manifestsDir = join(stateDir, "manifests");
  try {
    const entries = await readdir(manifestsDir);
    const manifests: RunManifest[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const raw = await readFile(join(manifestsDir, entry), "utf8");
      manifests.push(RunManifestSchema.parse(JSON.parse(raw)));
    }
    return manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw err;
  }
}
