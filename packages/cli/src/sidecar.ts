import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  applyPlan,
  createDefaultRegistry,
  listRunManifests,
  planAntigravityMigration,
  rollbackRun,
  scanAllSources,
} from "@agent-memory-bridge/core";

export interface RpcRequest {
  id: string | number;
  method: "ping" | "scan" | "plan" | "migrate" | "rollback" | "listManifests" | "listAdapters";
  params?: Record<string, unknown>;
}

export interface RpcResponse {
  id: string | number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export async function handleRpcRequest(req: RpcRequest): Promise<RpcResponse> {
  const params = req.params ?? {};
  const homeDir = typeof params.homeDir === "string" ? params.homeDir : homedir();
  const workspaceRoot =
    typeof params.workspaceRoot === "string" ? params.workspaceRoot : process.cwd();
  const stateDir = join(homeDir, ".agent-memory-bridge");

  try {
    switch (req.method) {
      case "ping":
        return { id: req.id, ok: true, result: { pong: true, version: "0.1.0" } };

      case "listAdapters": {
        const registry = createDefaultRegistry();
        return {
          id: req.id,
          ok: true,
          result: {
            sources: registry.listSources().map((s) => s.id),
            targets: registry.listTargets().map((t) => ({
              id: t.id,
              capabilities: t.capabilities,
            })),
          },
        };
      }

      case "scan": {
        const bundle = await scanAllSources({
          homeDir,
          workspaceRoot,
          archivePath: typeof params.archivePath === "string" ? params.archivePath : undefined,
        });
        return { id: req.id, ok: true, result: bundle };
      }

      case "plan":
      case "migrate": {
        const bundle = await scanAllSources({
          homeDir,
          workspaceRoot,
          archivePath: typeof params.archivePath === "string" ? params.archivePath : undefined,
        });
        const plan = await planAntigravityMigration(bundle, {
          scope:
            params.scope === "global" || params.scope === "workspace" || params.scope === "all"
              ? params.scope
              : "all",
          homeDir,
          workspaceRoot,
          pluginName: typeof params.pluginName === "string" ? params.pluginName : "imported-claude",
          bridgeLegacySse: Boolean(params.bridgeLegacySse),
          exportMemoryBank: Boolean(params.exportMemoryBank),
          exportMcpMemory: Boolean(params.exportMcpMemory),
          exportMem0: Boolean(params.exportMem0),
        });

        if (req.method === "plan") {
          return { id: req.id, ok: true, result: plan };
        }
        const applied = await applyPlan(plan, {
          stateDir,
          dryRun: false,
          onConflict:
            params.onConflict === "overwrite" || params.onConflict === "keep-both"
              ? params.onConflict
              : "skip",
        });
        return { id: req.id, ok: true, result: applied };
      }

      case "rollback": {
        const runId = typeof params.runId === "string" ? params.runId : "latest";
        const result = await rollbackRun(stateDir, runId, {
          force: Boolean(params.force),
        });
        return { id: req.id, ok: true, result };
      }

      case "listManifests": {
        const manifests = await listRunManifests(stateDir);
        return { id: req.id, ok: true, result: manifests };
      }

      default:
        return {
          id: req.id,
          ok: false,
          error: `Unknown RPC method: ${String(req.method)}`,
        };
    }
  } catch (err) {
    return {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runSidecarServer(): Promise<void> {
  const rl = createInterface({
    input: process.stdin,
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let res: RpcResponse;
    try {
      const req = JSON.parse(trimmed) as RpcRequest;
      res = await handleRpcRequest(req);
    } catch (err) {
      res = {
        id: "parse-error",
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    process.stdout.write(`${JSON.stringify(res)}\n`);
  }
}
