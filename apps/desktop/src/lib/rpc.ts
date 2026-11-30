import type { MigrationBundle } from "@agent-memory-bridge/ir";
import { invoke } from "@tauri-apps/api/core";

export interface TccAccessReport {
  claudeCodeReadable: boolean;
  claudeDesktopReadable: boolean;
  antigravityWritable: boolean;
}

export interface PlannedOperationView {
  targetPath: string;
  content: string;
  sourceRef: string;
  isVcsTracked: boolean;
  containsLocalSecrets?: boolean;
}

export interface MigrationPlanView {
  planId: string;
  createdAt: string;
  targetSystem: string;
  operations: PlannedOperationView[];
  warnings: MigrationBundle["warnings"];
  unconvertibleItems: MigrationBundle["unconvertibleItems"];
}

export interface ManifestSummary {
  runId: string;
  createdAt: string;
  targetSystem: string;
  rolledBackAt: string | null;
  operations: Array<{ path: string; action: string }>;
}

interface SidecarRpcResponse<T> {
  id: string | number;
  ok: boolean;
  result?: T;
  error?: string;
}

export async function callSidecar<T>(
  method:
    | "ping"
    | "scan"
    | "plan"
    | "migrate"
    | "rollback"
    | "listManifests"
    | "listAdapters"
    | "tutorAsk",
  params: Record<string, unknown> = {},
): Promise<T> {
  const res = await invoke<SidecarRpcResponse<T>>("sidecar_rpc", {
    method,
    params,
  });
  if (!res.ok) {
    throw new Error(res.error ?? `Sidecar RPC '${method}' failed`);
  }
  return res.result as T;
}

export async function checkTccAccess(): Promise<TccAccessReport> {
  return invoke<TccAccessReport>("check_tcc_access");
}

export async function storeApiKey(provider: string, secret: string): Promise<void> {
  await invoke("store_api_key", { provider, secret });
}

export async function hasApiKey(provider: string): Promise<boolean> {
  return invoke<boolean>("has_api_key", { provider });
}

export type { MigrationBundle };
