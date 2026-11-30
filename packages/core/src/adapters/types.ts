import type { MigrationBundle, SourceSystem } from "@agent-memory-bridge/ir";

export interface ScanOptions {
  /** Override home directory for testing */
  homeDir?: string;
  /** Workspace root to scan for project-level context */
  workspaceRoot?: string;
  /** Override Claude Desktop app data directory for testing */
  claudeDesktopDir?: string;
  /** Path to an archive file (e.g. Claude Web ZIP export) */
  archivePath?: string;
}

export interface EmitOptions {
  /** Target root directory (e.g. plugin dir or workspace root) */
  targetRoot: string;
  /** Prefix applied on name collisions (e.g. "imported-claude-") */
  namespacePrefix?: string;
  /** Whether target is VCS-tracked (enforces hard secret redaction) */
  isVcsTracked?: boolean;
}

export interface PlannedFileOp {
  targetPath: string;
  content: string;
  encoding?: "utf8" | "base64";
  mode?: number;
  sourceRef: string;
  sourceHash: string;
  isVcsTracked: boolean;
  containsLocalSecrets?: boolean;
}

export interface MigrationPlan {
  planId: string;
  createdAt: string;
  targetSystem: string;
  operations: PlannedFileOp[];
  warnings: MigrationBundle["warnings"];
  unconvertibleItems: MigrationBundle["unconvertibleItems"];
}

export interface TargetCapabilityMatrix {
  supportsRules: boolean;
  supportsGlobRules: boolean;
  supportsSkills: boolean;
  supportsSubagents: boolean;
  supportsMcpStdio: boolean;
  supportsMcpStreamableHttp: boolean;
  supportsMcpLegacySse: boolean;
  maxRuleFileBytes?: number;
}

export interface SourceAdapter {
  readonly id: string;
  readonly sourceSystem: SourceSystem;
  detect(options: ScanOptions): Promise<boolean>;
  scan(options: ScanOptions): Promise<MigrationBundle>;
}

export interface TargetAdapter {
  readonly id: string;
  readonly capabilities: TargetCapabilityMatrix;
  plan(bundle: MigrationBundle, options: EmitOptions): Promise<MigrationPlan>;
}
