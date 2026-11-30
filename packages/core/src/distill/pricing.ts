export interface ModelPricingEntry {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  isLocal: boolean;
  asOf: string;
  source: string;
}

export const PRICING_AS_OF = "2026-11-30";

export const MODEL_PRICING: Record<string, ModelPricingEntry> = {
  "gemini-2.5-flash": {
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
    isLocal: false,
    asOf: PRICING_AS_OF,
    source: "https://ai.google.dev/pricing",
  },
  "gemini-2.5-pro": {
    inputUsdPer1M: 1.25,
    outputUsdPer1M: 10.0,
    isLocal: false,
    asOf: PRICING_AS_OF,
    source: "https://ai.google.dev/pricing",
  },
  "claude-haiku-4-5": {
    inputUsdPer1M: 0.8,
    outputUsdPer1M: 4.0,
    isLocal: false,
    asOf: PRICING_AS_OF,
    source: "https://www.anthropic.com/pricing",
  },
  "gpt-4o-mini": {
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
    isLocal: false,
    asOf: PRICING_AS_OF,
    source: "https://openai.com/api/pricing/",
  },
  local: {
    inputUsdPer1M: 0,
    outputUsdPer1M: 0,
    isLocal: true,
    asOf: PRICING_AS_OF,
    source: "local-inference",
  },
};

export function estimateDistillCost(
  inputTokens: number,
  outputTokens: number,
  model: string,
  isLocalOverride?: boolean,
): { estimatedUsd: number; pricingAsOf: string; isLocal: boolean } {
  if (isLocalOverride) {
    return { estimatedUsd: 0, pricingAsOf: PRICING_AS_OF, isLocal: true };
  }
  const entry = MODEL_PRICING[model] ?? MODEL_PRICING["gpt-4o-mini"];
  if (!entry || entry.isLocal) {
    return { estimatedUsd: 0, pricingAsOf: PRICING_AS_OF, isLocal: true };
  }
  const usd =
    (inputTokens / 1_000_000) * entry.inputUsdPer1M +
    (outputTokens / 1_000_000) * entry.outputUsdPer1M;
  return {
    estimatedUsd: Number(usd.toFixed(6)),
    pricingAsOf: entry.asOf,
    isLocal: false,
  };
}
