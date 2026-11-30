import { useState } from "react";
import { callSidecar } from "../lib/rpc";
import { MascotAvatar } from "./MascotAvatar";
import { matchOfflineFaq } from "./offline-faq";
import { type TutorAppState, buildSanitizedTutorContext } from "./state-tips";
import type { ContextTip, DesktopTabId, MascotMood, TutorMessage } from "./types";

interface MascotDockProps {
  mood: MascotMood;
  tips: ContextTip[];
  appState: TutorAppState;
  distillProvider: string;
  muted: boolean;
  onToggleMute: () => void;
  onReplayTour: () => void;
  onStartDemo: () => void;
  onNavigateTab: (tab: DesktopTabId) => void;
}

type DockTab = "tips" | "tour" | "ask";

export function MascotDock({
  mood,
  tips,
  appState,
  distillProvider,
  muted,
  onToggleMute,
  onReplayTour,
  onStartDemo,
  onNavigateTab,
}: MascotDockProps) {
  const [open, setOpen] = useState(false);
  const [dockTab, setDockTab] = useState<DockTab>("tips");
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [messages, setMessages] = useState<TutorMessage[]>([
    {
      id: "welcome",
      sender: "ollie",
      text: "Hi! I'm Ollie. Ask me about rollback safety, MCP variables, 24 KB rule splitting, or click Replay Tour.",
      source: "offline-faq",
    },
  ]);

  const hasWarning = tips.some((t) => t.severity === "warn");

  async function handleAsk() {
    const q = question.trim();
    if (!q || asking) return;
    setQuestion("");

    const userMsg: TutorMessage = {
      id: `u-${Date.now()}`,
      sender: "user",
      text: q,
    };
    setMessages((prev) => [...prev, userMsg]);

    const offline = matchOfflineFaq(q);
    if (offline) {
      setMessages((prev) => [
        ...prev,
        {
          id: `o-${Date.now()}`,
          sender: "ollie",
          text: offline,
          source: "offline-faq",
        },
      ]);
      return;
    }

    setAsking(true);
    try {
      const sanitizedContext = buildSanitizedTutorContext(appState);
      const res = await callSidecar<{ answer: string }>("tutorAsk", {
        question: q,
        context: sanitizedContext,
        provider: distillProvider,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `o-${Date.now()}`,
          sender: "ollie",
          text: res.answer,
          source: "llm",
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `o-${Date.now()}`,
          sender: "ollie",
          text: "I couldn't reach a local Ollama/BYOK LLM for an open-ended answer. Try asking about rollback, MCP variables, 24 KB rules, Keychain, or TCC — or start Ollama in tab 4.",
          source: "offline-faq",
        },
      ]);
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="ollie-dock-container">
      {open && (
        <section className="ollie-popover" aria-label="Ollie Assistant">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
            <div className="row" style={{ gap: 8 }}>
              <MascotAvatar mood={mood} size={32} />
              <strong>Ollie Tutor</strong>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn secondary" onClick={onToggleMute}>
                {muted ? "Unmute" : "Mute"}
              </button>
              <button type="button" className="btn secondary" onClick={() => setOpen(false)}>
                ×
              </button>
            </div>
          </div>

          <div className="row" style={{ marginBottom: 10 }}>
            {(
              [
                ["tips", `Tips (${tips.length})`],
                ["tour", "Tour & Demo"],
                ["ask", "Ask Ollie"],
              ] as Array<[DockTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`nav-btn ${dockTab === id ? "active" : ""}`}
                style={{ padding: "5px 10px" }}
                onClick={() => setDockTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {dockTab === "tips" && (
            <div className="ollie-scroll">
              {tips.map((tip) => (
                <div key={tip.id} className="card" style={{ padding: 10, marginBottom: 8 }}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong style={{ fontSize: 12 }}>{tip.title}</strong>
                    <span className={`pill ${tip.severity === "warn" ? "warn" : "ok"}`}>
                      {tip.severity}
                    </span>
                  </div>
                  <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted)" }}>
                    {tip.body}
                  </p>
                  {tip.actionTab && tip.actionLabel && (
                    <button
                      type="button"
                      className="btn secondary"
                      style={{ marginTop: 8, padding: "4px 8px", fontSize: 11 }}
                      onClick={() => onNavigateTab(tip.actionTab as DesktopTabId)}
                    >
                      {tip.actionLabel}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {dockTab === "tour" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
                Walk through all 5 tabs with spotlight coach-marks or practice safely in Demo
                Sandbox.
              </p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setOpen(false);
                  onReplayTour();
                }}
              >
                Start Guided Tour (9 Steps)
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={() => {
                  setOpen(false);
                  onStartDemo();
                }}
              >
                {appState.demoMode ? "Reset Demo Sandbox" : "Try Demo Sandbox"}
              </button>
            </div>
          )}

          {dockTab === "ask" && (
            <div>
              <div className="ollie-scroll" style={{ maxHeight: 210, marginBottom: 8 }}>
                {messages.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      marginBottom: 8,
                      textAlign: m.sender === "user" ? "right" : "left",
                    }}
                  >
                    <div
                      className="card"
                      style={{
                        display: "inline-block",
                        padding: "7px 10px",
                        marginBottom: 0,
                        fontSize: 12,
                        maxWidth: "92%",
                        textAlign: "left",
                      }}
                    >
                      {m.text}
                    </div>
                  </div>
                ))}
              </div>
              <div className="row">
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder="Ask Ollie (e.g. rollback, MCP vars)..."
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleAsk();
                  }}
                />
                <button
                  type="button"
                  className="btn"
                  disabled={asking}
                  onClick={() => void handleAsk()}
                >
                  Ask
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <button
        type="button"
        className="ollie-fab"
        onClick={() => setOpen((v) => !v)}
        aria-label="Toggle Ollie Tutor"
        title="Ollie Tutor (?)"
      >
        <MascotAvatar mood={mood} size={40} />
        {hasWarning && !open && <span className="ollie-unread-dot" />}
      </button>
    </div>
  );
}
