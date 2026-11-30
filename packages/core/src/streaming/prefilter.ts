import { redactSecrets } from "../safety/secret-scanner.js";

export interface RawChatMessage {
  uuid?: string;
  sender?: string;
  text?: string;
  created_at?: string;
  content?: Array<{
    type?: string;
    text?: string;
    thinking?: string;
  }>;
}

export interface RawClaudeConversation {
  uuid: string;
  name?: string;
  created_at?: string;
  updated_at?: string;
  project_uuid?: string;
  chat_messages?: RawChatMessage[];
}

export interface NormalizedTurn {
  sender: "human" | "assistant";
  text: string;
}

export interface NormalizedConversation {
  uuid: string;
  title: string;
  updatedAt: string;
  projectUuid?: string;
  turns: NormalizedTurn[];
  humanTurnCount: number;
  humanCharCount: number;
  score: number;
}

export interface PreFilterOptions {
  minHumanTurns?: number;
  minHumanChars?: number;
  since?: string;
  topK?: number;
  now?: Date;
}

const UNSUPPORTED_BLOCK_MARKER = "This block is not supported on your current device yet";

function collapseLongCodeBlocks(text: string): string {
  return text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (full, lang: string, body: string) => {
    const lineCount = body.split("\n").length;
    if (lineCount <= 40) return full;
    return `[code omitted: ${lang || "text"}, ${lineCount} lines]`;
  });
}

function extractMessageText(msg: RawChatMessage): string {
  if (Array.isArray(msg.content) && msg.content.length > 0) {
    const textParts: string[] = [];
    for (const block of msg.content) {
      // Drop thinking (with signatures), tool_use, tool_result, and image blocks
      if (block.type === "text" && typeof block.text === "string") {
        textParts.push(block.text);
      }
    }
    const joined = textParts.join("\n").trim();
    if (joined.length > 0) {
      return joined;
    }
  }

  const fallback = typeof msg.text === "string" ? msg.text : "";
  return fallback
    .split("\n")
    .filter((line) => !line.includes(UNSUPPORTED_BLOCK_MARKER))
    .join("\n")
    .trim();
}

/**
 * Normalize and sanitize a raw Claude Web `conversations.json` record:
 * prefers `content[]` text blocks, strips tool/thinking noise, collapses >40-line code blocks,
 * and redacts secrets.
 */
export function normalizeConversation(
  raw: RawClaudeConversation,
  now = new Date(),
): NormalizedConversation | null {
  const rawMessages = Array.isArray(raw.chat_messages) ? raw.chat_messages : [];
  const turns: NormalizedTurn[] = [];
  let humanTurnCount = 0;
  let humanCharCount = 0;

  for (const msg of rawMessages) {
    const sender =
      msg.sender === "human" ? "human" : msg.sender === "assistant" ? "assistant" : null;
    if (!sender) continue;

    const extracted = extractMessageText(msg);
    if (extracted.length === 0) continue;

    const collapsed = collapseLongCodeBlocks(extracted);
    const cleaned = redactSecrets(collapsed).redacted.trim();
    if (cleaned.length === 0) continue;

    turns.push({ sender, text: cleaned });
    if (sender === "human") {
      humanTurnCount++;
      humanCharCount += cleaned.length;
    }
  }

  if (turns.length === 0) return null;

  const updatedAt = raw.updated_at ?? raw.created_at ?? now.toISOString();
  const normalized: NormalizedConversation = {
    uuid: raw.uuid,
    title: raw.name?.trim() || "Untitled conversation",
    updatedAt,
    projectUuid: raw.project_uuid,
    turns,
    humanTurnCount,
    humanCharCount,
    score: 0,
  };
  normalized.score = scoreConversation(normalized, now);
  return normalized;
}

const INSTRUCTION_SIGNAL_REGEX =
  /\b(always|never|prefer|remember|rule|convention|use\s+\w+|don't|do not|must)\b/gi;

/** Score a normalized conversation by recency (180d half-life), instruction density, and project boost. */
export function scoreConversation(conv: NormalizedConversation, now = new Date()): number {
  const updatedMs = Date.parse(conv.updatedAt);
  const ageDays = Number.isNaN(updatedMs)
    ? 365
    : Math.max(0, (now.getTime() - updatedMs) / 86_400_000);
  const recencyDecay = 0.5 ** (ageDays / 180);

  const humanText = conv.turns
    .filter((t) => t.sender === "human")
    .map((t) => t.text)
    .join("\n");
  const signalHits = (humanText.match(INSTRUCTION_SIGNAL_REGEX) ?? []).length;
  const instructionDensity = 1 + Math.min(3, signalHits / Math.max(1, conv.humanTurnCount));
  const projectBoost = conv.projectUuid ? 1.25 : 1.0;

  return Number((recencyDecay * instructionDensity * projectBoost).toFixed(4));
}

export function passesPreFilter(
  conv: NormalizedConversation,
  options: PreFilterOptions = {},
): boolean {
  const minTurns = options.minHumanTurns ?? 2;
  const minChars = options.minHumanChars ?? 120;

  if (conv.humanTurnCount < minTurns) return false;
  if (conv.humanCharCount < minChars) return false;

  if (options.since) {
    const sinceMs = Date.parse(options.since);
    const updatedMs = Date.parse(conv.updatedAt);
    if (!Number.isNaN(sinceMs) && !Number.isNaN(updatedMs) && updatedMs < sinceMs) {
      return false;
    }
  }
  return true;
}
