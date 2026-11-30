export type MascotMood = "idle" | "curious" | "thinking" | "warning" | "celebrating" | "sleeping";

export type DesktopTabId = "discovery" | "items" | "diff" | "distill" | "rollback";

export interface TourStep {
  id: string;
  tab: DesktopTabId;
  /** Matches `[data-tour="<target>"]` in App.tsx */
  target: string;
  title: string;
  body: string;
  proTip?: string;
  mood: MascotMood;
}

export interface ContextTip {
  id: string;
  severity: "info" | "warn";
  title: string;
  body: string;
  actionLabel?: string;
  actionTab?: DesktopTabId;
}

export interface SanitizedTutorContext {
  activeTab: DesktopTabId;
  demoMode: boolean;
  hasScanned: boolean;
  hasPlan: boolean;
  counts?: {
    globalPreferences: number;
    projectContexts: number;
    skillsAndWorkflows: number;
    subagents: number;
    mcpServers: number;
    episodicFacts: number;
    unconvertibleItems: number;
  };
  warningCodes: string[];
  activeManifestCount: number;
}

export interface TutorMessage {
  id: string;
  sender: "user" | "ollie";
  text: string;
  source?: "offline-faq" | "llm";
}
