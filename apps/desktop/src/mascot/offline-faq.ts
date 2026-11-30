interface FaqEntry {
  keywords: RegExp[];
  answer: string;
}

const OFFLINE_FAQS: readonly FaqEntry[] = [
  {
    keywords: [/overwrite/i, /agents\.md/i, /gemini\.md/i, /clobber/i, /safe/i],
    answer:
      "AgentMemoryBridge never overwrites your existing AGENTS.md or GEMINI.md. Global imports go into a reversible plugin (~/.gemini/config/plugins/imported-claude/), and workspace files are namespaced under .agents/rules/imported-claude-*.md.",
  },
  {
    keywords: [/rollback/i, /undo/i, /revert/i, /restore/i],
    answer:
      "Every apply writes a manifest in ~/.agent-memory-bridge/manifests/ and backs up overwritten files. Rollback replays changes in LIFO order and verifies SHA-256 hashes so any edits you made after migration are never overwritten.",
  },
  {
    keywords: [/keychain/i, /api\s*key/i, /byok/i, /secret/i, /redact/i],
    answer:
      "BYOK API keys are stored in your macOS Keychain via the native Rust shell — never in config files. Secrets in repo-tracked .agents/ files or remote LLM distillation prompts are automatically redacted.",
  },
  {
    keywords: [/variable/i, /disabled/i, /\$\{.*\}/i, /mcp/i],
    answer:
      "Antigravity plugin MCP configs don't expand OS env vars automatically. When a server uses ${VAR}, we declare it in `variables` and Antigravity starts the plugin disabled until you fill it in at customization://imported-claude.",
  },
  {
    keywords: [/sse/i, /mcp-remote/i, /streamable/i],
    answer:
      "Antigravity supports Streamable HTTP (/mcp) and stdio MCP servers, but not legacy /sse. Enable --bridge-sse in the CLI (or update the URL) to wrap legacy SSE endpoints with `npx -y mcp-remote <url>`.",
  },
  {
    keywords: [/24\s*kb/i, /22\s*kb/i, /split/i, /truncat/i, /budget/i],
    answer:
      "Antigravity caps each rule file at 24,000 bytes. We split any rule over 22 KB cleanly on H2/H3 heading boundaries so nothing is silently truncated.",
  },
  {
    keywords: [/tcc/i, /permission/i, /blocked/i, /desktop/i, /folder/i],
    answer:
      "macOS TCC protects ~/Library/Application Support/Claude. If direct access is blocked, click Choose Folder in Discovery to grant access via macOS's native file picker.",
  },
  {
    keywords: [/ollama/i, /local/i, /offline/i, /distill/i, /cost/i],
    answer:
      "Local Claude Code & Desktop migrations are 100% offline with zero LLM calls. Optional --distill for noisy Web ZIP chats defaults to local Ollama ($0) and enforces a strict Max USD cap + batch checkpoints for cloud BYOK.",
  },
  {
    keywords: [/demo/i, /sandbox/i, /practice/i],
    answer:
      "Click 'Try Demo Sandbox' in the left sidebar to practice the full Scan → Diff → Apply → Rollback flow using anonymized in-memory fixtures with zero disk writes.",
  },
];

export function matchOfflineFaq(question: string): string | null {
  const q = question.trim();
  if (q.length === 0) return null;

  let bestScore = 0;
  let bestAnswer: string | null = null;

  for (const entry of OFFLINE_FAQS) {
    let score = 0;
    for (const rx of entry.keywords) {
      if (rx.test(q)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestAnswer = entry.answer;
    }
  }

  return bestScore > 0 ? bestAnswer : null;
}
