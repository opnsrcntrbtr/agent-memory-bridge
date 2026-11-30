import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import {
  type ManifestSummary,
  type MigrationBundle,
  type MigrationPlanView,
  type PlannedOperationView,
  type TccAccessReport,
  callSidecar,
  checkTccAccess,
  hasApiKey,
  storeApiKey,
} from "./lib/rpc";

type TabId = "discovery" | "items" | "diff" | "distill" | "rollback";

export function App() {
  const [tab, setTab] = useState<TabId>("discovery");
  const [tcc, setTcc] = useState<TccAccessReport | null>(null);
  const [workspaceRoot, setWorkspaceRoot] = useState("");
  const [archivePath, setArchivePath] = useState("");
  const [target, setTarget] = useState("antigravity");
  const [scope, setScope] = useState<"global" | "workspace" | "all">("all");
  const [conflictPolicy, setConflictPolicy] = useState<"skip" | "overwrite" | "keep-both">("skip");
  const [exportMemoryBank, setExportMemoryBank] = useState(true);
  const [exportMcpMemory, setExportMcpMemory] = useState(true);
  const [exportMem0, setExportMem0] = useState(false);

  const [bundle, setBundle] = useState<MigrationBundle | null>(null);
  const [plan, setPlan] = useState<MigrationPlanView | null>(null);
  const [selectedOp, setSelectedOp] = useState<PlannedOperationView | null>(null);
  const [manifests, setManifests] = useState<ManifestSummary[]>([]);

  const [distillProvider, setDistillProvider] = useState("ollama");
  const [maxCostUsd, setMaxCostUsd] = useState("1.00");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [keyStored, setKeyStored] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void checkTccAccess()
      .then(setTcc)
      .catch(() => {
        // Running outside Tauri preview
      });
  }, []);

  useEffect(() => {
    void hasApiKey(distillProvider)
      .then(setKeyStored)
      .catch(() => setKeyStored(false));
  }, [distillProvider]);

  async function pickWorkspace() {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") setWorkspaceRoot(selected);
  }

  async function pickArchive() {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Claude Export ZIP", extensions: ["zip"] }],
    });
    if (typeof selected === "string") setArchivePath(selected);
  }

  async function handleScan() {
    setBusy(true);
    setStatusMsg("Scanning Claude sources...");
    try {
      const res = await callSidecar<MigrationBundle>("scan", {
        workspaceRoot: workspaceRoot || undefined,
        archivePath: archivePath || undefined,
      });
      setBundle(res);
      setStatusMsg(
        `Scanned ${res.stats.totalItems} item(s) across ${res.sourcesScanned.length} source(s).`,
      );
      setTab("items");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePlan() {
    setBusy(true);
    setStatusMsg("Planning migration (dry-run)...");
    try {
      const res = await callSidecar<MigrationPlanView>("plan", {
        workspaceRoot: workspaceRoot || undefined,
        archivePath: archivePath || undefined,
        scope,
        exportMemoryBank,
        exportMcpMemory,
        exportMem0,
      });
      setPlan(res);
      setSelectedOp(res.operations[0] ?? null);
      setStatusMsg(`Planned ${res.operations.length} file operation(s).`);
      setTab("diff");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleApply() {
    setBusy(true);
    setStatusMsg("Applying migration atomically...");
    try {
      const res = await callSidecar<{ runId: string; outcomes: unknown[] }>("migrate", {
        workspaceRoot: workspaceRoot || undefined,
        archivePath: archivePath || undefined,
        scope,
        onConflict: conflictPolicy,
        exportMemoryBank,
        exportMcpMemory,
        exportMem0,
      });
      setStatusMsg(`Applied run ${res.runId} (${res.outcomes.length} operations).`);
      await refreshManifests();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function refreshManifests() {
    try {
      const list = await callSidecar<ManifestSummary[]>("listManifests");
      setManifests(list);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRollback(runId: string) {
    setBusy(true);
    try {
      const res = await callSidecar<{ runId: string; abortedOnUserEdit: boolean }>("rollback", {
        runId,
      });
      setStatusMsg(
        res.abortedOnUserEdit
          ? `Rollback ${res.runId} paused to preserve post-migration user edits.`
          : `Rolled back ${res.runId} cleanly.`,
      );
      await refreshManifests();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveKey() {
    if (!apiKeyInput.trim()) return;
    await storeApiKey(distillProvider, apiKeyInput.trim());
    setApiKeyInput("");
    setKeyStored(true);
    setStatusMsg(`Stored ${distillProvider} API key in macOS Keychain.`);
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">AgentMemoryBridge</div>
        {(
          [
            ["discovery", "1. Discovery"],
            ["items", "2. Items & Memory"],
            ["diff", "3. Diff & Apply"],
            ["distill", "4. Distill & Keys"],
            ["rollback", "5. Rollback History"],
          ] as Array<[TabId, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`nav-btn ${tab === id ? "active" : ""}`}
            onClick={() => {
              setTab(id);
              if (id === "rollback") void refreshManifests();
            }}
          >
            {label}
          </button>
        ))}
      </aside>

      <main className="main">
        {statusMsg && (
          <div className="card">
            <strong>Status:</strong> {statusMsg}
          </div>
        )}

        {tab === "discovery" && (
          <>
            <div className="card">
              <h3>macOS Access & TCC Status</h3>
              <div className="row">
                <span className={`pill ${tcc?.claudeCodeReadable ? "ok" : "warn"}`}>
                  ~/.claude {tcc?.claudeCodeReadable ? "Readable" : "Grant via Picker"}
                </span>
                <span className={`pill ${tcc?.claudeDesktopReadable ? "ok" : "warn"}`}>
                  Claude Desktop {tcc?.claudeDesktopReadable ? "Readable" : "Grant via Picker"}
                </span>
                <span className={`pill ${tcc?.antigravityWritable ? "ok" : "warn"}`}>
                  ~/.gemini/config {tcc?.antigravityWritable ? "Ready" : "Will Create"}
                </span>
              </div>
            </div>

            <div className="card">
              <h3>Sources & Target</h3>
              <div className="row" style={{ marginBottom: 10 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder="Workspace repository path (optional)"
                  value={workspaceRoot}
                  onChange={(e) => setWorkspaceRoot(e.target.value)}
                />
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => void pickWorkspace()}
                >
                  Choose Folder
                </button>
              </div>
              <div className="row" style={{ marginBottom: 10 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder="Claude Web Export ZIP path (optional)"
                  value={archivePath}
                  onChange={(e) => setArchivePath(e.target.value)}
                />
                <button type="button" className="btn secondary" onClick={() => void pickArchive()}>
                  Choose ZIP
                </button>
              </div>
              <div className="row">
                <select
                  className="select"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="antigravity">Google Antigravity (Plugin + .agents/)</option>
                  <option value="cursor">Cursor (.cursor/rules + mcp.json)</option>
                  <option value="windsurf">Windsurf (.windsurf/)</option>
                  <option value="codex">OpenAI Codex (AGENTS.md + config.toml)</option>
                </select>
                <select
                  className="select"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as "global" | "workspace" | "all")}
                >
                  <option value="all">Scope: Global + Workspace</option>
                  <option value="global">Scope: Global Plugin Only</option>
                  <option value="workspace">Scope: Workspace Only</option>
                </select>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void handleScan()}
                >
                  Scan Sources
                </button>
              </div>
            </div>
          </>
        )}

        {tab === "items" && (
          <>
            <div className="card">
              <h3>Discovered IR Items</h3>
              {bundle ? (
                <div className="grid-3">
                  <div className="card">
                    Global Rules: {bundle.stats.countsByType.globalPreferences}
                  </div>
                  <div className="card">Projects: {bundle.stats.countsByType.projectContexts}</div>
                  <div className="card">
                    Skills / Cmds: {bundle.stats.countsByType.skillsAndWorkflows}
                  </div>
                  <div className="card">Subagents: {bundle.stats.countsByType.subagents}</div>
                  <div className="card">MCP Servers: {bundle.stats.countsByType.mcpServers}</div>
                  <div className="card">
                    Episodic Facts: {bundle.stats.countsByType.episodicFacts}
                  </div>
                </div>
              ) : (
                <p>Run Scan Sources first.</p>
              )}
            </div>

            <div className="card">
              <h3>Persistent Memory Store Exports</h3>
              <div className="row">
                <label>
                  <input
                    type="checkbox"
                    checked={exportMemoryBank}
                    onChange={(e) => setExportMemoryBank(e.target.checked)}
                  />{" "}
                  memories.jsonl + MEMORY.md
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={exportMcpMemory}
                    onChange={(e) => setExportMcpMemory(e.target.checked)}
                  />{" "}
                  @modelcontextprotocol/server-memory
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={exportMem0}
                    onChange={(e) => setExportMem0(e.target.checked)}
                  />{" "}
                  Mem0 Batch JSON
                </label>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void handlePlan()}
                >
                  Preview Plan & Diffs
                </button>
              </div>
            </div>
          </>
        )}

        {tab === "diff" && (
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Planned Operations ({plan?.operations.length ?? 0})</h3>
              <div className="row">
                <select
                  className="select"
                  value={conflictPolicy}
                  onChange={(e) =>
                    setConflictPolicy(e.target.value as "skip" | "overwrite" | "keep-both")
                  }
                >
                  <option value="skip">On conflict: Skip</option>
                  <option value="keep-both">On conflict: Keep Both</option>
                  <option value="overwrite">On conflict: Overwrite (Backup)</option>
                </select>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !plan}
                  onClick={() => void handleApply()}
                >
                  Apply Migration
                </button>
              </div>
            </div>

            {plan && (
              <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 12 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {plan.operations.map((op) => (
                    <button
                      key={op.targetPath}
                      type="button"
                      className={`nav-btn ${selectedOp?.targetPath === op.targetPath ? "active" : ""}`}
                      onClick={() => setSelectedOp(op)}
                    >
                      {op.targetPath.split("/").slice(-2).join("/")}
                    </button>
                  ))}
                </div>
                <pre className="diff-pane">
                  {selectedOp
                    ? selectedOp.containsLocalSecrets
                      ? "/* Local MCP config contains secret literals — masked in UI preview */"
                      : selectedOp.content
                    : "Select a file to preview"}
                </pre>
              </div>
            )}
          </div>
        )}

        {tab === "distill" && (
          <div className="card">
            <h3>LLM Distillation & macOS Keychain</h3>
            <div className="row" style={{ marginBottom: 12 }}>
              <select
                className="select"
                value={distillProvider}
                onChange={(e) => setDistillProvider(e.target.value)}
              >
                <option value="ollama">Ollama (Local Offline)</option>
                <option value="lmstudio">LM Studio (Local Offline)</option>
                <option value="gemini">Google Gemini (BYOK)</option>
                <option value="anthropic">Anthropic Claude (BYOK)</option>
                <option value="openai">OpenAI (BYOK)</option>
              </select>
              <input
                className="input"
                style={{ width: 120 }}
                value={maxCostUsd}
                onChange={(e) => setMaxCostUsd(e.target.value)}
                placeholder="Max USD"
              />
              <span className={`pill ${keyStored ? "ok" : "warn"}`}>
                {keyStored ? "Keychain: Saved" : "No Key Stored"}
              </span>
            </div>
            <div className="row">
              <input
                className="input"
                type="password"
                style={{ flex: 1 }}
                placeholder="Paste BYOK API key (stored securely in macOS Keychain)"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
              />
              <button type="button" className="btn" onClick={() => void handleSaveKey()}>
                Save to Keychain
              </button>
            </div>
          </div>
        )}

        {tab === "rollback" && (
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Migration Manifests & One-Click Rollback</h3>
              <button
                type="button"
                className="btn secondary"
                onClick={() => void refreshManifests()}
              >
                Refresh
              </button>
            </div>
            {manifests.length === 0 ? (
              <p>No migration runs recorded yet.</p>
            ) : (
              manifests.map((m) => (
                <div key={m.runId} className="card row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <strong>{m.runId}</strong> ({m.targetSystem}) — {m.operations.length} op(s)
                    {m.rolledBackAt && <span className="pill"> Rolled back</span>}
                  </div>
                  {!m.rolledBackAt && (
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy}
                      onClick={() => void handleRollback(m.runId)}
                    >
                      Rollback
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </main>
    </div>
  );
}
