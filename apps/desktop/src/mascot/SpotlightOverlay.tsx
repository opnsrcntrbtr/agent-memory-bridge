import { useEffect, useState } from "react";
import { MascotAvatar } from "./MascotAvatar";
import type { TourStep } from "./types";

interface SpotlightOverlayProps {
  steps: readonly TourStep[];
  stepIndex: number;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
  onStartDemo: () => void;
}

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function SpotlightOverlay({
  steps,
  stepIndex,
  onNext,
  onPrev,
  onClose,
  onStartDemo,
}: SpotlightOverlayProps) {
  const step = steps[stepIndex];
  const [rect, setRect] = useState<TargetRect | null>(null);

  useEffect(() => {
    if (!step) return;
    const selector = `[data-tour="${step.target}"]`;

    const measure = () => {
      const el = document.querySelector(selector);
      if (!el) {
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setRect({
        top: Math.max(8, r.top - 6),
        left: Math.max(8, r.left - 6),
        width: r.width + 12,
        height: r.height + 12,
      });
    };

    const timer = window.setTimeout(measure, 40);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", measure);
    };
  }, [step]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onNext();
      if (e.key === "ArrowLeft") onPrev();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, onNext, onPrev]);

  if (!step) return null;

  const isLast = stepIndex === steps.length - 1;

  return (
    <dialog open className="spotlight-backdrop" aria-label="Ollie Guided Tour">
      {rect && (
        <div
          className="spotlight-ring"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}

      <div className="spotlight-card">
        <div className="row" style={{ marginBottom: 8 }}>
          <MascotAvatar mood={step.mood} size={42} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 11, color: "var(--muted)" }}>
              Ollie Tour · Step {stepIndex + 1} of {steps.length}
            </div>
            <h4 style={{ margin: "2px 0 0" }}>{step.title}</h4>
          </div>
          <button type="button" className="btn secondary" onClick={onClose}>
            Skip
          </button>
        </div>

        <p style={{ margin: "8px 0", fontSize: 13, lineHeight: 1.5 }}>{step.body}</p>
        {step.proTip && (
          <div className="spotlight-protip">
            <strong>Tip:</strong> {step.proTip}
          </div>
        )}

        <div className="row" style={{ justifyContent: "space-between", marginTop: 12 }}>
          <button type="button" className="btn secondary" onClick={onStartDemo}>
            Try Demo Sandbox
          </button>
          <div className="row">
            <button
              type="button"
              className="btn secondary"
              disabled={stepIndex === 0}
              onClick={onPrev}
            >
              Back
            </button>
            <button type="button" className="btn" onClick={isLast ? onClose : onNext}>
              {isLast ? "Finish" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
