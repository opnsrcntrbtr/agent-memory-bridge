import type {
  ManifestSummary,
  MigrationBundle,
  MigrationPlanView,
  TccAccessReport,
} from "../lib/rpc";

const DEMO_SHA = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const DEMO_TIME = "2026-11-30T10:00:00.000Z";

export const DEMO_TCC_REPORT: TccAccessReport = {
  claudeCodeReadable: true,
  claudeDesktopReadable: true,
  antigravityWritable: true,
};

export const DEMO_BUNDLE: MigrationBundle = {
  schemaVersion: "1.0.0",
  bundleId: "550e8400-e29b-41d4-a716-446655440000",
  createdAt: DEMO_TIME,
  generator: { name: "agent-memory-bridge", version: "0.1.0" },
  sourcesScanned: [
    {
      sourceSystem: "claude-code",
      location: "demo://~/.claude + demo://sample-repo",
      scannedAt: DEMO_TIME,
      itemCount: 6,
    },
  ],
  globalPreferences: [
    {
      id: "claude-global-instructions",
      title: "Global TypeScript & Python Style",
      category: "coding-style",
      content: "Prefer strict TypeScript ESM with Vitest and uv + ruff for Python.",
      trigger: "always_on",
      priority: "normal",
      byteSize: 70,
      tags: ["demo", "global"],
      toolReferencesRewritten: [],
      provenance: {
        sourceSystem: "claude-code",
        sourceScope: "user",
        sourcePath: "demo://~/.claude/CLAUDE.md",
        extractedAt: DEMO_TIME,
        contentHash: DEMO_SHA,
        parserVersion: "0.1.0",
      },
    },
  ],
  projectContexts: [
    {
      id: "proj-demo",
      projectName: "sample-repo",
      workspaceRoot: "demo://sample-repo",
      instructions: [
        {
          id: "proj-rule-typescript",
          slug: "typescript",
          title: "TypeScript Rules",
          content: "Use .js extensions on relative ESM imports.",
          trigger: "glob",
          globs: ["src/**/*.{ts,tsx}"],
          importedPaths: [],
          isLocalOnly: false,
          byteSize: 45,
          provenance: {
            sourceSystem: "claude-code",
            sourceScope: "project",
            sourcePath: "demo://sample-repo/.claude/rules/typescript.md",
            extractedAt: DEMO_TIME,
            contentHash: DEMO_SHA,
            parserVersion: "0.1.0",
          },
        },
      ],
      referenceDocs: [],
      provenance: {
        sourceSystem: "claude-code",
        sourceScope: "project",
        sourcePath: "demo://sample-repo",
        extractedAt: DEMO_TIME,
        contentHash: DEMO_SHA,
        parserVersion: "0.1.0",
      },
    },
  ],
  skillsAndWorkflows: [
    {
      id: "command-user-review-pr",
      slug: "review-pr",
      name: "review-pr",
      kind: "slash-command",
      scope: "user",
      description: "Review a pull request for correctness and test coverage.",
      instructions: "Review the pull request thoroughly.",
      argumentPlaceholders: [{ raw: "$ARGUMENTS", rewritten: true }],
      triggerPatterns: ["/review-pr"],
      supportingFiles: [],
      provenance: {
        sourceSystem: "claude-code",
        sourceScope: "user",
        sourcePath: "demo://~/.claude/commands/review-pr.md",
        extractedAt: DEMO_TIME,
        contentHash: DEMO_SHA,
        parserVersion: "0.1.0",
      },
    },
  ],
  subagents: [
    {
      id: "agent-user-code-reviewer",
      slug: "code-reviewer",
      name: "code-reviewer",
      scope: "user",
      description: "Reviews diffs for bugs and security issues.",
      systemPrompt: "Inspect the diff and report concrete issues.",
      role: "subagent",
      toolGrants: {
        mode: "explicit",
        canonicalTools: ["file_read", "shell_exec"],
        rawSourceTools: ["Read", "Bash"],
        unmappedTools: [],
      },
      provenance: {
        sourceSystem: "claude-code",
        sourceScope: "user",
        sourcePath: "demo://~/.claude/agents/code-reviewer.md",
        extractedAt: DEMO_TIME,
        contentHash: DEMO_SHA,
        parserVersion: "0.1.0",
      },
    },
  ],
  mcpServers: [
    {
      id: "mcp-user-remote-api",
      name: "remote-api",
      scope: "user",
      disabled: false,
      transport: {
        kind: "streamable-http",
        url: "https://mcp.example.invalid/mcp",
        headers: {
          Authorization: {
            kind: "variable-ref",
            template: "Bearer ${API_TOKEN}",
            varNames: ["API_TOKEN"],
          },
        },
      },
      variables: [
        {
          name: "API_TOKEN",
          title: "Api Token",
          description: "Environment value for API_TOKEN",
          required: true,
        },
      ],
      droppedSourceFields: ["type"],
      provenance: {
        sourceSystem: "claude-code",
        sourceScope: "user",
        sourcePath: "demo://~/.claude.json",
        extractedAt: DEMO_TIME,
        contentHash: DEMO_SHA,
        parserVersion: "0.1.0",
      },
    },
  ],
  episodicFacts: [
    {
      id: "demo-fact-1",
      kind: "preference",
      scope: "user",
      title: "Verification Gate",
      statement: "Always run npm run verify before committing.",
      confidence: 1,
      recency: { observedAt: DEMO_TIME },
      tags: ["demo"],
      entities: [],
      relations: [],
      distilled: false,
      provenance: {
        sourceSystem: "claude-code",
        sourceScope: "user",
        sourcePath: "demo://~/.claude/projects/sample/memory/feedback.md",
        extractedAt: DEMO_TIME,
        contentHash: DEMO_SHA,
        parserVersion: "0.1.0",
      },
    },
  ],
  warnings: [
    {
      code: "RULE_EXCEEDS_24KB",
      severity: "warn",
      message: "Demo rule exceeded 22 KB and was split into 2 parts.",
    },
    {
      code: "LEGACY_SSE_MCP",
      severity: "warn",
      message: "Demo legacy SSE server flagged for mcp-remote stdio bridge.",
    },
  ],
  unconvertibleItems: [
    {
      sourceSystem: "claude-code",
      kind: "claude-hooks",
      identifier: "demo://~/.claude/settings.json",
      reason: "Claude Code hooks differ from Antigravity hooks.json.",
      provenance: {
        sourceSystem: "claude-code",
        sourceScope: "user",
        sourcePath: "demo://~/.claude/settings.json",
        extractedAt: DEMO_TIME,
        contentHash: DEMO_SHA,
        parserVersion: "0.1.0",
      },
    },
  ],
  redactions: [],
  stats: {
    totalItems: 6,
    countsByType: {
      globalPreferences: 1,
      projectContexts: 1,
      skillsAndWorkflows: 1,
      subagents: 1,
      mcpServers: 1,
      episodicFacts: 1,
      unconvertibleItems: 1,
    },
    totalBytesScanned: 2048,
    durationMs: 14,
  },
};

export const DEMO_PLAN: MigrationPlanView = {
  planId: "demo-plan-1",
  createdAt: DEMO_TIME,
  targetSystem: "antigravity",
  warnings: DEMO_BUNDLE.warnings,
  unconvertibleItems: DEMO_BUNDLE.unconvertibleItems,
  operations: [
    {
      targetPath: "~/.gemini/config/plugins/imported-claude/plugin.json",
      sourceRef: "amb:plugin-manifest",
      isVcsTracked: false,
      content: JSON.stringify(
        {
          name: "imported-claude",
          displayName: "Imported Claude Settings",
          version: "1.0.0",
          description: "Demo reversible plugin bundle.",
        },
        null,
        2,
      ),
    },
    {
      targetPath: "~/.gemini/config/plugins/imported-claude/mcp_config.json",
      sourceRef: "amb:mcp-config",
      isVcsTracked: false,
      containsLocalSecrets: true,
      content: "{}",
    },
    {
      targetPath: "sample-repo/.agents/rules/imported-claude-typescript.md",
      sourceRef: "demo://sample-repo/.claude/rules/typescript.md",
      isVcsTracked: true,
      content:
        '---\ntrigger: glob\nglobs: "**/src/**/*.ts, **/src/**/*.tsx"\n---\n\nUse .js extensions on relative ESM imports.\n',
    },
    {
      targetPath: "~/.agent-memory-bridge/memory/mcp-graph.jsonl",
      sourceRef: "amb:mcp-memory-graph",
      isVcsTracked: false,
      content:
        '{"type":"entity","name":"User_preference","entityType":"preference","observations":["Verification Gate: Always run npm run verify before committing."]}\n',
    },
    {
      targetPath: "sample-repo/AGENTS.md",
      sourceRef: "amb:codex-agents-md",
      isVcsTracked: true,
      content:
        "# Global TypeScript & Python Style\n\nPrefer strict TypeScript ESM with Vitest and uv + ruff for Python.\n",
    },
    {
      targetPath: "sample-repo/.codex/config.toml",
      sourceRef: "amb:codex-config-toml",
      isVcsTracked: false,
      content:
        '[mcp_servers."remote-api"]\nurl = "https://mcp.example.invalid/mcp"\n\n[mcp_servers."remote-api".http_headers]\nAuthorization = "Bearer ${API_TOKEN}"\n',
    },
  ],
};

export function createDemoManifest(): ManifestSummary {
  return {
    runId: `demo-run-${new Date().toISOString().slice(11, 19).replace(/:/g, "-")}`,
    createdAt: new Date().toISOString(),
    targetSystem: "antigravity (demo)",
    rolledBackAt: null,
    operations: DEMO_PLAN.operations.map((op) => ({
      path: op.targetPath,
      action: "create",
    })),
  };
}
