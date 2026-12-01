import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useState } from "react";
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
import { MascotDock } from "./mascot/MascotDock";
import { SpotlightOverlay } from "./mascot/SpotlightOverlay";
import { DEMO_BUNDLE, DEMO_PLAN, DEMO_TCC_REPORT, createDemoManifest } from "./mascot/demo-sandbox";
import { type TutorAppState, resolveContextTips, resolveMascotMood } from "./mascot/state-tips";
import { OLLIE_TOUR_STEPS } from "./mascot/tour-steps";
import type { DesktopTabId } from "./mascot/types";

const TOUR_STORAGE_KEY = "amb.ollie.tourCompleted";
const MUTE_STORAGE_KEY = "amb.ollie.muted";

export function App() {
  const [tab, setTab] = useState<DesktopTabId>("discovery");
  const [tcc, setTcc] = useState<TccAccessReport | null>(null);
  const [workspaceRoot, setWorkspaceRoot] = useState("");
  const [archivePath, setArchivePath] = useState("");
  const [target, setTarget] = useState("antigravity+codex");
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
  const [justSucceeded, setJustSucceeded] = useState(false);

  // Ollie Tutor & Demo Sandbox state
  const [demoMode, setDemoMode] = useState(false);
  const [tourActive, setTourActive] = useState(() => {
    try {
      return window.localStorage.getItem(TOUR_STORAGE_KEY) !== "true";
    } catch {
      return false;
    }
  });
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [ollieMuted, setOllieMuted] = useState(() => {
    try {
      return window.localStorage.getItem(MUTE_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });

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

  const startTour = useCallback(() => {
    setTourStepIndex(0);
    setTourActive(true);
    const first = OLLIE_TOUR_STEPS[0];
    if (first) setTab(first.tab);
  }, []);

  const closeTour = useCallback(() => {
    setTourActive(false);
    try {
      window.localStorage.setItem(TOUR_STORAGE_KEY, "true");
    } catch {
      // Ignore storage errors
    }
  }, []);

  const goToTourStep = useCallback((nextIdx: number) => {
    const clamped = Math.max(0, Math.min(OLLIE_TOUR_STEPS.length - 1, nextIdx));
    setTourStepIndex(clamped);
    const step = OLLIE_TOUR_STEPS[clamped];
    if (step) setTab(step.tab);
  }, []);

  // Scripted end-to-end walkthrough for recording (active only when VITE_AUTO_DEMO=1)
  useEffect(() => {
    if (import.meta.env.VITE_AUTO_DEMO !== "1") return;
    let cancelled = false;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const demoWs = "/tmp/amb-demo-home/workspace";

    void (async () => {
      setTab("discovery");
      setWorkspaceRoot(demoWs);
      setTarget("antigravity+codex");
      setTourStepIndex(0);
      setTourActive(true);
      await sleep(3200);
      if (cancelled) return;

      setTourStepIndex(1);
      await sleep(3000);
      if (cancelled) return;

      setTourStepIndex(2);
      await sleep(3000);
      if (cancelled) return;

      setTourActive(false);
      setStatusMsg("Scanning Claude Code + Desktop sources...");
      await sleep(1200);
      if (cancelled) return;

      const scanned = await callSidecar<MigrationBundle>("scan", {
        workspaceRoot: demoWs,
      });
      if (cancelled) return;
      setBundle(scanned);
      setStatusMsg(
        `Scanned ${scanned.stats.totalItems} item(s) across ${scanned.sourcesScanned.length} source(s).`,
      );
      setTab("items");
      await sleep(4500);
      if (cancelled) return;

      setStatusMsg("Planning Antigravity + OpenAI Codex migration (dry-run)...");
      const planned = await callSidecar<MigrationPlanView>("plan", {
        workspaceRoot: demoWs,
        target: "antigravity+codex",
        scope: "all",
        exportMemoryBank: true,
        exportMcpMemory: true,
        exportMem0: false,
      });
      if (cancelled) return;
      setPlan(planned);
      setTab("diff");
      setStatusMsg(
        `Planned ${planned.operations.length} file operation(s) for Antigravity + Codex.`,
      );

      const keyPatterns = [
        "plugin.json",
        "mcp_config.json",
        "typescript.md",
        "AGENTS.md",
        "config.toml",
        "mcp-graph.jsonl",
      ];
      const showcaseOps = keyPatterns
        .map((pat) => planned.operations.find((o) => o.targetPath.includes(pat)))
        .filter((o): o is PlannedOperationView => Boolean(o));
      const opsToShow = showcaseOps.length > 0 ? showcaseOps : planned.operations.slice(0, 6);

      for (const op of opsToShow) {
        if (cancelled) return;
        setSelectedOp(op);
        await sleep(2200);
      }
      if (cancelled) return;

      setStatusMsg("Applying migration atomically to Antigravity + Codex...");
      const applied = await callSidecar<{ runId: string; outcomes: unknown[] }>("migrate", {
        workspaceRoot: demoWs,
        target: "antigravity+codex",
        scope: "all",
        onConflict: "overwrite",
        exportMemoryBank: true,
        exportMcpMemory: true,
        exportMem0: false,
      });
      if (cancelled) return;
      setJustSucceeded(true);
      setStatusMsg(`Applied run ${applied.runId} (${applied.outcomes.length} operations).`);
      await sleep(3500);
      if (cancelled) return;

      setJustSucceeded(false);
      setTab("distill");
      await sleep(4200);
      if (cancelled) return;

      setTab("rollback");
      const list = await callSidecar<ManifestSummary[]>("listManifests");
      if (cancelled) return;
      setManifests(list);
      await sleep(2800);
      if (cancelled) return;

      const active = list.find((m) => m.rolledBackAt === null);
      if (active) {
        const rb = await callSidecar<{ runId: string; abortedOnUserEdit: boolean }>("rollback", {
          runId: active.runId,
        });
        if (cancelled) return;
        setJustSucceeded(!rb.abortedOnUserEdit);
        setStatusMsg(`Rolled back ${rb.runId} cleanly — all target files restored.`);
        const refreshed = await callSidecar<ManifestSummary[]>("listManifests");
        if (!cancelled) setManifests(refreshed);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  function startDemoSandbox() {
    setDemoMode(true);
    setTourActive(false);
    setTcc(DEMO_TCC_REPORT);
    setWorkspaceRoot("demo://sample-repo");
    setArchivePath("");
    setBundle(DEMO_BUNDLE);
    setPlan(DEMO_PLAN);
    setSelectedOp(DEMO_PLAN.operations[0] ?? null);
    setManifests([]);
    setJustSucceeded(false);
    setTab("discovery");
    setStatusMsg(
      "Demo Sandbox loaded — click Scan, Preview Diffs, Apply, and Rollback safely in memory.",
    );
  }

  function exitDemoSandbox() {
    setDemoMode(false);
    setBundle(null);
    setPlan(null);
    setSelectedOp(null);
    setManifests([]);
    setWorkspaceRoot("");
    setJustSucceeded(false);
    setStatusMsg("Exited Demo Sandbox.");
    void checkTccAccess()
      .then(setTcc)
      .catch(() => setTcc(null));
  }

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
    if (demoMode) {
      setBundle(DEMO_BUNDLE);
      setJustSucceeded(false);
      setStatusMsg(
        `[Demo] Scanned ${DEMO_BUNDLE.stats.totalItems} item(s) across ${DEMO_BUNDLE.sourcesScanned.length} source(s).`,
      );
      setTab("items");
      return;
    }

    setBusy(true);
    setJustSucceeded(false);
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
    if (demoMode) {
      setPlan(DEMO_PLAN);
      setSelectedOp(DEMO_PLAN.operations[0] ?? null);
      setStatusMsg(`[Demo] Planned ${DEMO_PLAN.operations.length} file operation(s) (0 written).`);
      setTab("diff");
      return;
    }

    setBusy(true);
    setJustSucceeded(false);
    setStatusMsg("Planning migration (dry-run)...");
    try {
      const res = await callSidecar<MigrationPlanView>("plan", {
        workspaceRoot: workspaceRoot || undefined,
        archivePath: archivePath || undefined,
        target,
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
    if (demoMode) {
      const demoRun = createDemoManifest();
      setManifests((prev) => [demoRun, ...prev]);
      setJustSucceeded(true);
      setStatusMsg(
        `[Demo] Simulated atomic apply ${demoRun.runId} (${demoRun.operations.length} operations).`,
      );
      return;
    }

    setBusy(true);
    setJustSucceeded(false);
    setStatusMsg("Applying migration atomically...");
    try {
      const res = await callSidecar<{ runId: string; outcomes: unknown[] }>("migrate", {
        workspaceRoot: workspaceRoot || undefined,
        archivePath: archivePath || undefined,
        target,
        scope,
        onConflict: conflictPolicy,
        exportMemoryBank,
        exportMcpMemory,
        exportMem0,
      });
      setJustSucceeded(true);
      setStatusMsg(`Applied run ${res.runId} (${res.outcomes.length} operations).`);
      await refreshManifests();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function refreshManifests() {
    if (demoMode) return;
    try {
      const list = await callSidecar<ManifestSummary[]>("listManifests");
      setManifests(list);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRollback(runId: string) {
    if (demoMode) {
      setManifests((prev) =>
        prev.map((m) => (m.runId === runId ? { ...m, rolledBackAt: new Date().toISOString() } : m)),
      );
      setJustSucceeded(true);
      setStatusMsg(`[Demo] Rolled back ${runId} cleanly in memory.`);
      return;
    }

    setBusy(true);
    setJustSucceeded(false);
    try {
      const res = await callSidecar<{
        runId: string;
        abortedOnUserEdit: boolean;
      }>("rollback", {
        runId,
      });
      setJustSucceeded(!res.abortedOnUserEdit);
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

  const tutorState: TutorAppState = useMemo(
    () => ({
      tab,
      demoMode,
      busy,
      justSucceeded,
      tcc,
      bundle,
      plan,
      manifests,
    }),
    [tab, demoMode, busy, justSucceeded, tcc, bundle, plan, manifests],
  );

  const contextTips = useMemo(() => resolveContextTips(tutorState), [tutorState]);
  const mascotMood = useMemo(
    () => resolveMascotMood(tutorState, ollieMuted),
    [tutorState, ollieMuted],
  );

  function toggleMute() {
    setOllieMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MUTE_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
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
          ] as Array<[DesktopTabId, string]>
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

        <div className="sidebar-tutor">
          <div style={{ fontSize: 11, color: "var(--muted)", paddingLeft: 4 }}>Ollie Tutor</div>
          <button
            type="button"
            className="btn secondary"
            style={{ fontSize: 12, padding: "6px 10px" }}
            onClick={startTour}
          >
            Replay Tour
          </button>
          <button
            type="button"
            className="btn secondary"
            style={{ fontSize: 12, padding: "6px 10px" }}
            onClick={demoMode ? exitDemoSandbox : startDemoSandbox}
          >
            {demoMode ? "Exit Demo Sandbox" : "Try Demo Sandbox"}
          </button>
        </div>
      </aside>

      <main className="main">
        {demoMode && (
          <div className="card demo-banner">
            <div>
              <strong>Demo Sandbox Active</strong> — Real <code>~/.claude</code> and{" "}
              <code>~/.gemini</code> files are untouched.
            </div>
            <button type="button" className="btn secondary" onClick={exitDemoSandbox}>
              Exit Demo
            </button>
          </div>
        )}

        {statusMsg && (
          <div className="card">
            <strong>Status:</strong> {statusMsg}
          </div>
        )}

        {tab === "discovery" && (
          <>
            <div className="card" data-tour="tcc-status">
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

            <div className="card" data-tour="sources-picker">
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
              <div className="row" data-tour="target-scope">
                <select
                  className="select"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="antigravity+codex">Google Antigravity + OpenAI Codex</option>
                  <option value="antigravity">Google Antigravity (Plugin + .agents/)</option>
                  <option value="codex">OpenAI Codex (AGENTS.md + config.toml)</option>
                  <option value="cursor">Cursor (.cursor/rules + mcp.json)</option>
                  <option value="windsurf">Windsurf (.windsurf/)</option>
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
            <div className="card" data-tour="ir-counts">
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

            <div className="card" data-tour="memory-exports">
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
          <div className="card" data-tour="diff-preview">
            <div
              className="row"
              style={{ justifyContent: "space-between", marginBottom: 12 }}
              data-tour="apply-controls"
            >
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
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "280px 1fr",
                  gap: 12,
                }}
              >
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
          <div className="card" data-tour="distill-panel">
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
          <div className="card" data-tour="rollback-list">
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

      <MascotDock
        mood={mascotMood}
        tips={contextTips}
        appState={tutorState}
        distillProvider={distillProvider}
        muted={ollieMuted}
        onToggleMute={toggleMute}
        onReplayTour={startTour}
        onStartDemo={startDemoSandbox}
        onNavigateTab={setTab}
      />

      {tourActive && (
        <SpotlightOverlay
          steps={OLLIE_TOUR_STEPS}
          stepIndex={tourStepIndex}
          onNext={() => goToTourStep(tourStepIndex + 1)}
          onPrev={() => goToTourStep(tourStepIndex - 1)}
          onClose={closeTour}
          onStartDemo={startDemoSandbox}
        />
      )}
    </div>
  );
}
