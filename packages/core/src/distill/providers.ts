import type { z } from "zod";

export interface DistillCompletionResult<T> {
  data: T;
  inputTokens: number;
  outputTokens: number;
}

export interface DistillProvider {
  readonly name: string;
  readonly model: string;
  readonly isLocal: boolean;
  estimateTokens(text: string): number;
  completeStructured<T>(
    prompt: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<DistillCompletionResult<T>>;
}

export interface ProviderConfig {
  provider: "ollama" | "lmstudio" | "openai" | "gemini" | "anthropic";
  model?: string;
  baseUrl?: string;
  apiKey?: string;
}

function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function extractJsonFromText(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  return JSON.parse(candidate);
}

export class OpenAiCompatibleProvider implements DistillProvider {
  readonly name: string;
  readonly model: string;
  readonly isLocal: boolean;
  private readonly baseUrl: string;
  private readonly apiKey?: string;

  constructor(opts: {
    name: string;
    model: string;
    baseUrl: string;
    isLocal: boolean;
    apiKey?: string;
  }) {
    this.name = opts.name;
    this.model = opts.model;
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.isLocal = opts.isLocal;
    this.apiKey = opts.apiKey;
  }

  estimateTokens(text: string): number {
    return approxTokens(text);
  }

  async completeStructured<T>(
    prompt: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<DistillCompletionResult<T>> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: this.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You extract concise, structured developer preferences and episodic facts. Respond with valid JSON only.",
          },
          { role: "user", content: prompt },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`${this.name} HTTP ${res.status}: ${await res.text()}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = json.choices?.[0]?.message?.content ?? "{}";
    const parsed = schema.parse(extractJsonFromText(content));

    return {
      data: parsed,
      inputTokens: json.usage?.prompt_tokens ?? approxTokens(prompt),
      outputTokens: json.usage?.completion_tokens ?? approxTokens(content),
    };
  }
}

export class GeminiProvider implements DistillProvider {
  readonly name = "gemini";
  readonly model: string;
  readonly isLocal = false;
  private readonly apiKey: string;

  constructor(model: string, apiKey: string) {
    this.model = model;
    this.apiKey = apiKey;
  }

  estimateTokens(text: string): number {
    return approxTokens(text);
  }

  async completeStructured<T>(
    prompt: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<DistillCompletionResult<T>> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
    }

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    };
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
    const parsed = schema.parse(extractJsonFromText(text));

    return {
      data: parsed,
      inputTokens: json.usageMetadata?.promptTokenCount ?? approxTokens(prompt),
      outputTokens: json.usageMetadata?.candidatesTokenCount ?? approxTokens(text),
    };
  }
}

export class AnthropicProvider implements DistillProvider {
  readonly name = "anthropic";
  readonly model: string;
  readonly isLocal = false;
  private readonly apiKey: string;

  constructor(model: string, apiKey: string) {
    this.model = model;
    this.apiKey = apiKey;
  }

  estimateTokens(text: string): number {
    return approxTokens(text);
  }

  async completeStructured<T>(
    prompt: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<DistillCompletionResult<T>> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 4096,
        temperature: 0.1,
        system:
          "You extract concise, structured developer preferences and episodic facts. Respond with valid JSON only.",
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Anthropic HTTP ${res.status}: ${await res.text()}`);
    }

    const json = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = json.content?.find((c) => c.type === "text")?.text ?? "{}";
    const parsed = schema.parse(extractJsonFromText(text));

    return {
      data: parsed,
      inputTokens: json.usage?.input_tokens ?? approxTokens(prompt),
      outputTokens: json.usage?.output_tokens ?? approxTokens(text),
    };
  }
}

export function createDistillProvider(config: ProviderConfig): DistillProvider {
  switch (config.provider) {
    case "ollama":
      return new OpenAiCompatibleProvider({
        name: "ollama",
        model: config.model ?? "llama3.2",
        baseUrl: config.baseUrl ?? "http://localhost:11434/v1",
        isLocal: true,
      });
    case "lmstudio":
      return new OpenAiCompatibleProvider({
        name: "lmstudio",
        model: config.model ?? "local-model",
        baseUrl: config.baseUrl ?? "http://localhost:1234/v1",
        isLocal: true,
      });
    case "openai": {
      const apiKey = config.apiKey ?? process.env.OPENAI_API_KEY;
      if (!apiKey) throw new Error("Missing OPENAI_API_KEY for openai provider");
      return new OpenAiCompatibleProvider({
        name: "openai",
        model: config.model ?? "gpt-4o-mini",
        baseUrl: config.baseUrl ?? "https://api.openai.com/v1",
        isLocal: false,
        apiKey,
      });
    }
    case "gemini": {
      const apiKey = config.apiKey ?? process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error("Missing GEMINI_API_KEY for gemini provider");
      return new GeminiProvider(config.model ?? "gemini-2.5-flash", apiKey);
    }
    case "anthropic": {
      const apiKey = config.apiKey ?? process.env.ANTHROPIC_API_KEY;
      if (!apiKey) {
        throw new Error("Missing ANTHROPIC_API_KEY for anthropic provider");
      }
      return new AnthropicProvider(config.model ?? "claude-haiku-4-5", apiKey);
    }
  }
}
