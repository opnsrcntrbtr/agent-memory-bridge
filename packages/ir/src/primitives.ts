import { z } from "zod";

export const SourceSystemSchema = z.enum([
  "claude-code",
  "claude-desktop",
  "claude-cowork",
  "claude-web-export",
  "cursor",
  "windsurf",
  "codex",
  "gemini-cli",
  "antigravity",
]);
export type SourceSystem = z.infer<typeof SourceSystemSchema>;

export const ScopeSchema = z.enum(["user", "project", "organization", "conversation"]);
export type Scope = z.infer<typeof ScopeSchema>;

export const RuleTriggerSchema = z.enum(["always_on", "glob", "model_decision", "manual"]);
export type RuleTrigger = z.infer<typeof RuleTriggerSchema>;

export const Sha256Schema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export type Sha256 = z.infer<typeof Sha256Schema>;

export const SlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-_]{0,63}$/);
export type Slug = z.infer<typeof SlugSchema>;

export const IsoDateTimeSchema = z.string().datetime();
export type IsoDateTime = z.infer<typeof IsoDateTimeSchema>;

export const CanonicalToolSchema = z.enum([
  "file_read",
  "file_edit",
  "file_write",
  "shell_exec",
  "task_manage",
  "web_search",
  "web_fetch",
  "mcp",
  "unknown",
]);
export type CanonicalTool = z.infer<typeof CanonicalToolSchema>;
