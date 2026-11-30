import { CodexSourceAdapter, CodexTargetAdapter } from "./codex/index.js";
import { CursorSourceAdapter, CursorTargetAdapter } from "./cursor/index.js";
import { ClaudeCodeSourceAdapter } from "./sources/claude-code/index.js";
import { ClaudeDesktopSourceAdapter } from "./sources/claude-desktop/index.js";
import { ClaudeWebZipSourceAdapter } from "./sources/claude-web-zip/index.js";
import { AntigravityPluginTargetAdapter } from "./targets/antigravity-plugin/index.js";
import { AntigravityWorkspaceTargetAdapter } from "./targets/antigravity-workspace/index.js";
import type { SourceAdapter, TargetAdapter } from "./types.js";
import { WindsurfSourceAdapter, WindsurfTargetAdapter } from "./windsurf/index.js";

/** Extensible registry for source and target adapters (supports third-party SDK plugins). */
export class AdapterRegistry {
  private readonly sources = new Map<string, SourceAdapter>();
  private readonly targets = new Map<string, TargetAdapter>();

  registerSource(adapter: SourceAdapter): this {
    this.sources.set(adapter.id, adapter);
    return this;
  }

  registerTarget(adapter: TargetAdapter): this {
    this.targets.set(adapter.id, adapter);
    return this;
  }

  getSource(id: string): SourceAdapter | undefined {
    return this.sources.get(id);
  }

  getTarget(id: string): TargetAdapter | undefined {
    return this.targets.get(id);
  }

  listSources(): SourceAdapter[] {
    return [...this.sources.values()];
  }

  listTargets(): TargetAdapter[] {
    return [...this.targets.values()];
  }
}

export function createDefaultRegistry(): AdapterRegistry {
  return new AdapterRegistry()
    .registerSource(new ClaudeCodeSourceAdapter())
    .registerSource(new ClaudeDesktopSourceAdapter())
    .registerSource(new ClaudeWebZipSourceAdapter())
    .registerSource(new CursorSourceAdapter())
    .registerSource(new WindsurfSourceAdapter())
    .registerSource(new CodexSourceAdapter())
    .registerTarget(new AntigravityPluginTargetAdapter())
    .registerTarget(new AntigravityWorkspaceTargetAdapter())
    .registerTarget(new CursorTargetAdapter())
    .registerTarget(new WindsurfTargetAdapter())
    .registerTarget(new CodexTargetAdapter());
}
