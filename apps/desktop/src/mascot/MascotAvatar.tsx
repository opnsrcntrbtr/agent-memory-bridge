import type { MascotMood } from "./types";

interface MascotAvatarProps {
  mood: MascotMood;
  size?: number;
}

/**
 * Ollie the Archivist Owl — flat vector macOS-adaptive SVG mascot
 * with 6 reactive mood states and reduced-motion CSS support.
 */
export function MascotAvatar({ mood, size = 40 }: MascotAvatarProps) {
  const isSleeping = mood === "sleeping";
  const isWarning = mood === "warning";
  const isCelebrating = mood === "celebrating";
  const isThinking = mood === "thinking";
  const isCurious = mood === "curious";

  const accentStroke = isWarning ? "var(--warn)" : isCelebrating ? "var(--ok)" : "var(--accent)";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`ollie-svg ollie-mood-${mood}`}
      role="img"
      aria-label={`Ollie the Archivist Owl (${mood})`}
    >
      {/* Subtle outer halo */}
      <circle
        cx="32"
        cy="32"
        r="30"
        fill="var(--ollie-bg, #1f2430)"
        stroke={accentStroke}
        strokeWidth="2"
      />

      {/* Ear tufts */}
      <path d="M18 18 L24 22 L20 26 Z" fill="var(--ollie-plumage, #4b5563)" />
      <path d="M46 18 L40 22 L44 26 Z" fill="var(--ollie-plumage, #4b5563)" />

      {/* Owl body */}
      <ellipse cx="32" cy="36" rx="17" ry="18" fill="var(--ollie-plumage, #4b5563)" />
      {/* Belly */}
      <ellipse cx="32" cy="42" rx="10" ry="10" fill="var(--ollie-belly, #9ca3af)" opacity="0.35" />

      {/* Wings (lifted on celebrating) */}
      <path
        d={
          isCelebrating ? "M15 34 Q8 22 16 18 Q18 28 19 36 Z" : "M15 32 Q11 38 16 46 Q19 40 19 34 Z"
        }
        fill="var(--ollie-wing, #374151)"
      />
      <path
        d={
          isCelebrating
            ? "M49 34 Q56 22 48 18 Q46 28 45 36 Z"
            : "M49 32 Q53 38 48 46 Q45 40 45 34 Z"
        }
        fill="var(--ollie-wing, #374151)"
      />

      {/* Archivist glasses */}
      <circle
        cx="25"
        cy="29"
        r="6.5"
        fill="var(--ollie-lens, #0f1115)"
        stroke={accentStroke}
        strokeWidth="2"
      />
      <circle
        cx="39"
        cy="29"
        r="6.5"
        fill="var(--ollie-lens, #0f1115)"
        stroke={accentStroke}
        strokeWidth="2"
      />
      <line x1="31.5" y1="29" x2="32.5" y2="29" stroke={accentStroke} strokeWidth="2" />

      {/* Eyes */}
      {isSleeping ? (
        <>
          <path d="M22 29 Q25 32 28 29" stroke="#e5e7eb" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M36 29 Q39 32 42 29" stroke="#e5e7eb" strokeWidth="1.8" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle
            cx={isCurious ? 26 : 25}
            cy={isThinking ? 28 : 29}
            r="2.3"
            fill="#f9fafb"
            className="ollie-eye"
          />
          <circle
            cx={isCurious ? 40 : 39}
            cy={isThinking ? 28 : 29}
            r="2.3"
            fill="#f9fafb"
            className="ollie-eye"
          />
        </>
      )}

      {/* Beak */}
      <path d="M30 33 L34 33 L32 37 Z" fill="#f59e0b" />

      {/* Mood badge */}
      {isWarning && <circle cx="52" cy="12" r="5" fill="var(--warn)" />}
      {isCelebrating && (
        <path
          d="M48 12 L51 15 L56 9"
          stroke="var(--ok)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
