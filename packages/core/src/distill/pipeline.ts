import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { EpisodicFact, GlobalPreference } from "@agent-memory-bridge/ir";
import { z } from "zod";
import { atomicWriteFile } from "../safety/atomic-writer.js";
import { sha256 } from "../safety/hash.js";
import { redactSecrets, scanSecrets } from "../safety/secret-scanner.js";
import type { NormalizedConversation } from "../streaming/prefilter.js";
import { estimateDistillCost } from "./pricing.js";
import type { DistillProvider } from "./providers.js";
import { rewriteClaudeToolReferences } from "./tool-rewriter.js";

const DistillBatchOutputSchema = z.object({
  preferences: z
    .array(
      z.object({
        title: z.string().min(1),
        category: z
          .enum([
            "coding-style",
            "communication",
            "workflow",
            "tooling",
            "safety",
            "domain",
            "general",
          ])
          .default("general"),
        content: z.string().min(1),
        sourceConversationId: z.string().optional(),
      }),
    )
    .default([]),
  facts: z
    .array(
      z.object({
        title: z.string().min(1),
        kind: z
          .enum(["user-profile", "feedback", "decision", "project-fact", "reference", "preference"])
          .default("preference"),
        statement: z.string().min(1),
        confidence: z.number().min(0).max(1).default(0.8),
        tags: z.array(z.string()).default([]),
        sourceConversationId: z.string().optional(),
      }),
    )
    .default([]),
});

type DistillBatchOutput = z.infer<typeof DistillBatchOutputSchema>;

interface BatchCheckpoint {
  batchIndex: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  output: DistillBatchOutput;
}

export interface DistillOptions {
  provider: DistillProvider;
  stateDir: string;
  archiveHash: string;
  maxCostUsd?: number;
  maxBatchTokens?: number;
}

export interface DistillPipelineResult {
  completedBatches: number;
  totalBatches: number;
  stoppedOnBudget: boolean;
  preferences: GlobalPreference[];
  facts: EpisodicFact[];
  tokensUsed: number;
  estimatedCostUsd: number;
}

function buildBatchPrompt(convs: NormalizedConversation[]): string {
  const rendered = convs
    .map(
      (c) =>
        `### Conversation ${c.uuid} (${c.updatedAt}) — ${c.title}\n${c.turns
          .map((t) => `[${t.sender}]: ${t.text}`)
          .join("\n")}`,
    )
    .join("\n\n");

  return [
    "Extract durable developer preferences (rules/coding style/workflow) and episodic facts from these conversations.",
    "Ignore one-off debugging noise. Return JSON with keys: preferences (title, category, content, sourceConversationId) and facts (title, kind, statement, confidence, tags, sourceConversationId).",
    "",
    rendered,
  ].join("\n");
}

function packConversationBatches(
  conversations: NormalizedConversation[],
  provider: DistillProvider,
  maxBatchTokens: number,
): NormalizedConversation[][] {
  const batches: NormalizedConversation[][] = [];
  let current: NormalizedConversation[] = [];
  let currentTokens = 0;

  for (const conv of conversations) {
    const convText = conv.turns.map((t) => t.text).join("\n");
    const tokens = provider.estimateTokens(convText);
    if (current.length > 0 && currentTokens + tokens > maxBatchTokens) {
      batches.push(current);
      current = [];
      currentTokens = 0;
    }
    current.push(conv);
    currentTokens += tokens;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

/**
 * Resumable map-reduce `--distill` pipeline with mandatory egress secret scrubbing,
 * batch checkpointing, `--max-cost` guardrails, deduplication, and Claude-to-Antigravity rewriting.
 */
export async function distillConversations(
  conversations: NormalizedConversation[],
  options: DistillOptions,
): Promise<DistillPipelineResult> {
  const maxBatchTokens = options.maxBatchTokens ?? 16_000;
  const maxCostUsd =
    options.maxCostUsd ?? (options.provider.isLocal ? Number.POSITIVE_INFINITY : 1.0);
  const cacheDir = join(
    options.stateDir,
    "cache",
    "distill",
    options.archiveHash.replace(/^sha256:/, ""),
  );
  await mkdir(cacheDir, { recursive: true });

  const batches = packConversationBatches(conversations, options.provider, maxBatchTokens);
  const checkpoints: BatchCheckpoint[] = [];
  let totalCostUsd = 0;
  let totalTokens = 0;
  let stoppedOnBudget = false;

  for (let i = 0; i < batches.length; i++) {
    const cpPath = join(cacheDir, `batch-${i}.json`);
    try {
      const existingRaw = await readFile(cpPath, "utf8");
      const existing = JSON.parse(existingRaw) as BatchCheckpoint;
      checkpoints.push(existing);
      totalTokens += existing.inputTokens + existing.outputTokens;
      totalCostUsd += existing.estimatedCostUsd;
      continue;
    } catch {
      // Cache miss; process batch
    }

    const batch = batches[i] ?? [];
    const rawPrompt = buildBatchPrompt(batch);

    // Mandatory secret redaction before remote LLM egress
    const safePrompt = options.provider.isLocal ? rawPrompt : redactSecrets(rawPrompt).redacted;

    if (!options.provider.isLocal && scanSecrets(safePrompt).length > 0) {
      throw new Error(`Refusing remote LLM egress: unredacted secret detected in batch ${i}`);
    }

    const estInputTokens = options.provider.estimateTokens(safePrompt);
    const estCost = estimateDistillCost(
      estInputTokens,
      1000,
      options.provider.model,
      options.provider.isLocal,
    ).estimatedUsd;

    if (totalCostUsd + estCost > maxCostUsd) {
      stoppedOnBudget = true;
      break;
    }

    const res = await options.provider.completeStructured(safePrompt, DistillBatchOutputSchema);
    const actualCost = estimateDistillCost(
      res.inputTokens,
      res.outputTokens,
      options.provider.model,
      options.provider.isLocal,
    ).estimatedUsd;

    const cp: BatchCheckpoint = {
      batchIndex: i,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      estimatedCostUsd: actualCost,
      output: res.data,
    };
    await atomicWriteFile(cpPath, `${JSON.stringify(cp, null, 2)}\n`, {
      mode: 0o600,
    });
    checkpoints.push(cp);
    totalTokens += res.inputTokens + res.outputTokens;
    totalCostUsd += actualCost;

    if (totalCostUsd >= maxCostUsd) {
      if (i < batches.length - 1) {
        stoppedOnBudget = true;
      }
      break;
    }
  }

  const now = new Date().toISOString();
  const seenPrefKeys = new Set<string>();
  const seenFactKeys = new Set<string>();
  const preferences: GlobalPreference[] = [];
  const facts: EpisodicFact[] = [];

  for (const cp of checkpoints) {
    for (const pref of cp.output.preferences) {
      const rewritten = rewriteClaudeToolReferences(pref.content.trim());
      const dedupeKey = rewritten.content.toLowerCase().replace(/\s+/g, " ");
      if (seenPrefKeys.has(dedupeKey)) continue;
      seenPrefKeys.add(dedupeKey);

      preferences.push({
        id: `distilled-pref-${preferences.length + 1}`,
        title: pref.title,
        category: pref.category,
        content: rewritten.content,
        trigger: "always_on",
        priority: "normal",
        byteSize: Buffer.byteLength(rewritten.content, "utf8"),
        tags: ["distilled", "claude-web"],
        toolReferencesRewritten: rewritten.rewrites,
        provenance: {
          sourceSystem: "claude-web-export",
          sourceScope: "user",
          conversationId: pref.sourceConversationId,
          extractedAt: now,
          contentHash: sha256(rewritten.content),
          parserVersion: "0.1.0",
        },
      });
    }

    for (const fact of cp.output.facts) {
      const rewritten = rewriteClaudeToolReferences(fact.statement.trim());
      const dedupeKey = rewritten.content.toLowerCase().replace(/\s+/g, " ");
      if (seenFactKeys.has(dedupeKey)) continue;
      seenFactKeys.add(dedupeKey);

      facts.push({
        id: `distilled-fact-${facts.length + 1}`,
        kind: fact.kind,
        scope: "user",
        title: fact.title,
        statement: rewritten.content,
        confidence: fact.confidence,
        recency: { observedAt: now },
        tags: [...new Set(["distilled", "claude-web", ...fact.tags])],
        entities: [],
        relations: [],
        distilled: true,
        provenance: {
          sourceSystem: "claude-web-export",
          sourceScope: "user",
          conversationId: fact.sourceConversationId,
          extractedAt: now,
          contentHash: sha256(rewritten.content),
          parserVersion: "0.1.0",
        },
      });
    }
  }

  return {
    completedBatches: checkpoints.length,
    totalBatches: batches.length,
    stoppedOnBudget,
    preferences,
    facts,
    tokensUsed: totalTokens,
    estimatedCostUsd: Number(totalCostUsd.toFixed(6)),
  };
}
