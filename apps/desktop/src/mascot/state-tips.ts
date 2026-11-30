import type { MigrationBundle, MigrationPlanView, TccAccessReport } from "../lib/rpc";
import type { ManifestSummary } from "../lib/rpc";
import type { ContextTip, DesktopTabId, MascotMood, SanitizedTutorContext } from "./types";

export interface TutorAppState {
  tab: DesktopTabId;
  demoMode: boolean;
  busy: boolean;
  justSucceeded: boolean;
  tcc: TccAccessReport | null;
  bundle: MigrationBundle | null;
  plan: MigrationPlanView | null;
  manifests: ManifestSummary[];
}

export function resolveContextTips(state: TutorAppState): ContextTip[] {
  const tips: ContextTip[] = [];

  if (state.demoMode) {
    tips.push({
      id: "demo-active",
      severity: "info",
      title: "Demo Sandbox Active",
      body: "You are practicing with anonymized fixture data. Real ~/.claude and ~/.gemini files are untouched.",
    });
  }

  if (state.tcc && !state.tcc.claudeDesktopReadable && !state.demoMode) {
    tips.push({
      id: "tcc-desktop-blocked",
      severity: "warn",
      title: "Claude Desktop folder gated by macOS",
      body: "Direct read of ~/Library/Application Support/Claude was blocked by macOS TCC. Use Choose Folder if you want to include Claude Desktop MCP configs.",
      actionLabel: "Go to Discovery",
      actionTab: "discovery",
    });
  }

  const warnings = state.plan?.warnings ?? state.bundle?.warnings ?? [];
  if (warnings.some((w) => w.code === "LEGACY_SSE_MCP")) {
    tips.push({
      id: "legacy-sse-mcp",
      severity: "warn",
      title: "Legacy SSE MCP server detected",
      body: "Antigravity requires Streamable HTTP. Use --bridge-sse (npx -y mcp-remote) or point the server URL to its /mcp endpoint.",
    });
  }

  if (warnings.some((w) => w.code === "RULE_EXCEEDS_24KB")) {
    tips.push({
      id: "rule-split-24kb",
      severity: "info",
      title: "Large rule split for Antigravity",
      body: "A rule exceeded 22 KB and was split on H2/H3 headings so it stays under Antigravity's 24 KB truncation cap.",
    });
  }

  const varsCount = state.bundle?.mcpServers.reduce((acc, s) => acc + s.variables.length, 0) ?? 0;
  if (varsCount > 0) {
    tips.push({
      id: "mcp-variables-disabled",
      severity: "info",
      title: `${varsCount} MCP variable(s) declared`,
      body: "Antigravity starts plugins with declared variables disabled until you fill them in on customization://imported-claude and enable the plugin.",
    });
  }

  if ((state.bundle?.unconvertibleItems.length ?? 0) > 0) {
    tips.push({
      id: "unconvertible-items",
      severity: "info",
      title: `${state.bundle?.unconvertibleItems.length} item(s) skipped safely`,
      body: "Claude hooks, permissions, and Cowork runtime sessions use incompatible schemas and were skipped rather than mis-translated.",
    });
  }

  if (state.plan?.operations.some((op) => op.containsLocalSecrets)) {
    tips.push({
      id: "masked-local-secrets",
      severity: "warn",
      title: "Local MCP secrets masked in preview",
      body: "Secret literals are hidden in this UI preview and written only to chmod 0600 local plugin configs — never to VCS-tracked .agents/ files.",
    });
  }

  if (tips.length === 0) {
    const tabDefaults: Record<DesktopTabId, ContextTip> = {
      discovery: {
        id: "tab-discovery",
        severity: "info",
        title: "Ready to scan",
        body: "Click Scan Sources (or Try Demo Sandbox in the sidebar) to inspect your Claude setup without modifying any files.",
      },
      items: {
        id: "tab-items",
        severity: "info",
        title: "Review normalized items",
        body: "Toggle your persistent memory exports below, then click Preview Plan & Diffs.",
      },
      diff: {
        id: "tab-diff",
        severity: "info",
        title: "Inspect before applying",
        body: "Select any planned file on the left to review its exact output before writing.",
      },
      distill: {
        id: "tab-distill",
        severity: "info",
        title: "Local-first distillation",
        body: "Ollama runs 100% offline. Cloud BYOK keys are stored in your macOS Keychain, never in JSON files.",
      },
      rollback: {
        id: "tab-rollback",
        severity: "info",
        title: "Safe LIFO undo",
        body: "Active runs can be rolled back in one click; post-migration user edits are always protected.",
      },
    };
    tips.push(tabDefaults[state.tab]);
  }

  return tips;
}

export function resolveMascotMood(state: TutorAppState, muted: boolean): MascotMood {
  if (muted) return "sleeping";
  if (state.busy) return "thinking";
  if (state.justSucceeded) return "celebrating";

  const tips = resolveContextTips(state);
  if (tips.some((t) => t.severity === "warn")) {
    return "warning";
  }
  if (state.tab === "discovery" || state.tab === "items") {
    return "curious";
  }
  return "idle";
}

export function buildSanitizedTutorContext(state: TutorAppState): SanitizedTutorContext {
  const warningCodes = [
    ...new Set(
      [...(state.bundle?.warnings ?? []), ...(state.plan?.warnings ?? [])].map((w) => w.code),
    ),
  ];

  return {
    activeTab: state.tab,
    demoMode: state.demoMode,
    hasScanned: state.bundle !== null,
    hasPlan: state.plan !== null,
    counts: state.bundle
      ? {
          globalPreferences: state.bundle.stats.countsByType.globalPreferences,
          projectContexts: state.bundle.stats.countsByType.projectContexts,
          skillsAndWorkflows: state.bundle.stats.countsByType.skillsAndWorkflows,
          subagents: state.bundle.stats.countsByType.subagents,
          mcpServers: state.bundle.stats.countsByType.mcpServers,
          episodicFacts: state.bundle.stats.countsByType.episodicFacts,
          unconvertibleItems: state.bundle.stats.countsByType.unconvertibleItems,
        }
      : undefined,
    warningCodes,
    activeManifestCount: state.manifests.filter((m) => m.rolledBackAt === null).length,
  };
}
