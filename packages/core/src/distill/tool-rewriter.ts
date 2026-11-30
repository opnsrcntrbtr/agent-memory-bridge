import type { ToolRewriteNote } from "@agent-memory-bridge/ir";

interface ToolReplacementRule {
  pattern: RegExp;
  from: string;
  to: string;
}

const TOOL_REWRITE_RULES: readonly ToolReplacementRule[] = [
  { pattern: /\bBash tool\b/gi, from: "Bash tool", to: "shell (run_command)" },
  { pattern: /\bEdit tool\b/gi, from: "Edit tool", to: "edit_file" },
  { pattern: /\bMultiEdit\b/g, from: "MultiEdit", to: "edit_file" },
  { pattern: /\bWrite tool\b/gi, from: "Write tool", to: "write_file" },
  { pattern: /\bRead tool\b/gi, from: "Read tool", to: "read_file" },
  { pattern: /\bWebSearch\b/g, from: "WebSearch", to: "search_web" },
  { pattern: /\bWebFetch\b/g, from: "WebFetch", to: "search_web" },
  { pattern: /\bCLAUDE\.md\b/g, from: "CLAUDE.md", to: "workspace rules" },
];

/** Deterministically rewrite Claude-specific tool and config references for Antigravity. */
export function rewriteClaudeToolReferences(text: string): {
  content: string;
  rewrites: ToolRewriteNote[];
} {
  let out = text;
  const rewrites: ToolRewriteNote[] = [];

  for (const rule of TOOL_REWRITE_RULES) {
    if (rule.pattern.test(out)) {
      rule.pattern.lastIndex = 0;
      out = out.replace(rule.pattern, rule.to);
      rewrites.push({ from: rule.from, to: rule.to });
    }
  }

  return { content: out, rewrites };
}
