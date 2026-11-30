import { z } from "zod";
import { ProvenanceSchema } from "./provenance.js";

export const EnvValueSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("literal"),
    value: z.string(),
    /** Flags high-entropy/token-like literals so UI/logs never print them */
    isSecretSuspected: z.boolean().default(false),
  }),
  z.object({
    /** e.g. "FOO": "${FOO}" or "${env:FOO}" -> dropped on Antigravity plugin stdio env */
    kind: z.literal("env-passthrough"),
    varName: z.string().min(1),
  }),
  z.object({
    /** Normalized "${VAR}" template, e.g. "Bearer ${GITHUB_TOKEN}" */
    kind: z.literal("variable-ref"),
    template: z.string().min(1),
    varNames: z.array(z.string().min(1)).min(1),
  }),
]);
export type EnvValue = z.infer<typeof EnvValueSchema>;

export const McpVariableSpecSchema = z.object({
  name: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  defaultHint: z.string().optional(),
  required: z.boolean().default(true),
});
export type McpVariableSpec = z.infer<typeof McpVariableSpecSchema>;

export const McpTransportSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("stdio"),
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    /** Must be absolute before emitting Antigravity plugin config */
    cwd: z.string().optional(),
    cwdResolved: z.boolean().default(false),
    env: z.record(z.string(), EnvValueSchema).default({}),
  }),
  z.object({
    kind: z.literal("streamable-http"),
    url: z.string().url(),
    headers: z.record(z.string(), EnvValueSchema).default({}),
  }),
  z.object({
    /** Antigravity rejects raw legacy SSE; target offers stdio bridge via mcp-remote */
    kind: z.literal("legacy-sse"),
    url: z.string().url(),
    headers: z.record(z.string(), EnvValueSchema).default({}),
    requiresStdioBridge: z.literal(true).default(true),
    suggestedBridgeCommand: z.tuple([
      z.literal("npx"),
      z.literal("-y"),
      z.literal("mcp-remote"),
      z.string().url(),
    ]),
  }),
]);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const McpServerConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  scope: z.enum(["user", "project"]),
  projectRef: z.string().optional(),
  disabled: z.boolean().default(false),
  transport: McpTransportSchema,
  /** Maps 1:1 to Antigravity's plugin mcp_config.json `variables` array */
  variables: z.array(McpVariableSpecSchema).default([]),
  /** Source-specific fields dropped on normalization (e.g. timeout, trust, alwaysAllow) */
  droppedSourceFields: z.array(z.string()).default([]),
  provenance: ProvenanceSchema,
});
export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;
