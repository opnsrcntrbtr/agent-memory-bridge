import type {
  EnvValue,
  McpServerConfig,
  McpVariableSpec,
  MigrationWarning,
  Provenance,
} from "@agent-memory-bridge/ir";
import { sha256 } from "../safety/hash.js";
import { scanSecrets } from "../safety/secret-scanner.js";

const DROPPED_SERVER_KEYS = new Set(["type", "timeout", "trust", "alwaysAllow"]);

function toReadableTitle(varName: string): string {
  return varName
    .split(/[_-]+/)
    .filter((p) => p.length > 0)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(" ");
}

function normalizeEnvString(
  rawKey: string,
  rawValue: string,
  isEnvMap: boolean,
  variablesMap: Map<string, McpVariableSpec>,
): EnvValue {
  const trimmed = rawValue.trim();

  // Exact passthrough in stdio env map: "X": "${X}" | "$X" | "${env:X}"
  if (isEnvMap) {
    if (
      trimmed === `\${${rawKey}}` ||
      trimmed === `$${rawKey}` ||
      trimmed === `\${env:${rawKey}}`
    ) {
      return { kind: "env-passthrough", varName: rawKey };
    }
  }

  // Rewrite ${env:VAR}, ${VAR:-default}, and bare $VAR to ${VAR}
  let normalized = rawValue;
  const defaults = new Map<string, string>();
  normalized = normalized.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, "${$1}");
  normalized = normalized.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*):-([^}]*)\}/g,
    (_full, name: string, defVal: string) => {
      defaults.set(name, defVal);
      return `\${${name}}`;
    },
  );
  normalized = normalized.replace(/(?<!\$)\$([A-Za-z_][A-Za-z0-9_]*)\b/g, "${$1}");

  const varNames = [...normalized.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)]
    .map((m) => m[1])
    .filter((v): v is string => Boolean(v));

  if (varNames.length > 0) {
    const uniqueVars = [...new Set(varNames)];
    for (const varName of uniqueVars) {
      if (!variablesMap.has(varName)) {
        const defaultHint = defaults.get(varName);
        variablesMap.set(varName, {
          name: varName,
          title: toReadableTitle(varName),
          description: defaultHint
            ? `Environment value for ${varName} (default: ${defaultHint})`
            : `Environment value for ${varName}`,
          defaultHint,
          required: defaultHint === undefined,
        });
      }
    }
    return {
      kind: "variable-ref",
      template: normalized,
      varNames: uniqueVars,
    };
  }

  return {
    kind: "literal",
    value: rawValue,
    isSecretSuspected: scanSecrets(rawValue).length > 0,
  };
}

function normalizeRecordMap(
  record: unknown,
  isEnvMap: boolean,
  variablesMap: Map<string, McpVariableSpec>,
): Record<string, EnvValue> {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return {};
  }
  const out: Record<string, EnvValue> = {};
  for (const [key, val] of Object.entries(record)) {
    if (typeof val === "string") {
      out[key] = normalizeEnvString(key, val, isEnvMap, variablesMap);
    }
  }
  return out;
}

export interface NormalizeMcpResult {
  servers: McpServerConfig[];
  warnings: MigrationWarning[];
}

/** Normalize raw `mcpServers` JSON objects into IR `McpServerConfig[]` records. */
export function normalizeMcpServers(
  rawServers: Record<string, unknown>,
  baseProvenance: Omit<Provenance, "contentHash">,
  scope: "user" | "project",
  projectRef?: string,
): NormalizeMcpResult {
  const servers: McpServerConfig[] = [];
  const warnings: MigrationWarning[] = [];

  for (const [name, rawEntry] of Object.entries(rawServers)) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      continue;
    }

    const entry = rawEntry as Record<string, unknown>;
    const droppedSourceFields = Object.keys(entry).filter((k) => DROPPED_SERVER_KEYS.has(k));
    const variablesMap = new Map<string, McpVariableSpec>();
    const provenance: Provenance = {
      ...baseProvenance,
      contentHash: sha256(JSON.stringify(entry)),
    };
    const id = `mcp-${scope}-${name}`;

    const rawUrl =
      typeof entry.url === "string"
        ? entry.url
        : typeof entry.serverUrl === "string"
          ? entry.serverUrl
          : undefined;

    if (rawUrl) {
      const headers = normalizeRecordMap(entry.headers, false, variablesMap);
      const isLegacySse =
        entry.type === "sse" || rawUrl.toLowerCase().replace(/\/+$/, "").endsWith("/sse");

      if (isLegacySse) {
        warnings.push({
          code: "LEGACY_SSE_MCP",
          severity: "warn",
          itemId: id,
          message: `MCP server '${name}' uses legacy SSE (${rawUrl}), which Antigravity does not support directly.`,
          remediation: `Use Streamable HTTP or bridge via: npx -y mcp-remote ${rawUrl}`,
          provenance,
        });
        servers.push({
          id,
          name,
          scope,
          projectRef,
          disabled: Boolean(entry.disabled),
          transport: {
            kind: "legacy-sse",
            url: rawUrl,
            headers,
            requiresStdioBridge: true,
            suggestedBridgeCommand: ["npx", "-y", "mcp-remote", rawUrl],
          },
          variables: [...variablesMap.values()],
          droppedSourceFields,
          provenance,
        });
      } else {
        servers.push({
          id,
          name,
          scope,
          projectRef,
          disabled: Boolean(entry.disabled),
          transport: {
            kind: "streamable-http",
            url: rawUrl,
            headers,
          },
          variables: [...variablesMap.values()],
          droppedSourceFields,
          provenance,
        });
      }
      continue;
    }

    if (typeof entry.command === "string" && entry.command.length > 0) {
      const args = Array.isArray(entry.args)
        ? entry.args.filter((a): a is string => typeof a === "string")
        : [];
      const env = normalizeRecordMap(entry.env, true, variablesMap);
      const cwd = typeof entry.cwd === "string" ? entry.cwd : undefined;
      const cwdResolved = cwd ? cwd.startsWith("/") || /^[A-Za-z]:\\/.test(cwd) : false;

      servers.push({
        id,
        name,
        scope,
        projectRef,
        disabled: Boolean(entry.disabled),
        transport: {
          kind: "stdio",
          command: entry.command,
          args,
          cwd,
          cwdResolved,
          env,
        },
        variables: [...variablesMap.values()],
        droppedSourceFields,
        provenance,
      });
    }
  }

  return { servers, warnings };
}
