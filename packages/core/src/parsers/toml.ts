import type { EnvValue, McpServerConfig } from "@agent-memory-bridge/ir";

function stripTomlComment(line: string): string {
  let inQuotes = false;
  let quoteChar = "";
  let escaped = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i);
    if (inQuotes) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quoteChar) {
        inQuotes = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuotes = true;
      quoteChar = ch;
    } else if (ch === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) return [];
    const parts: unknown[] = [];
    let buf = "";
    let inQuotes = false;
    let quoteChar = "";
    for (let i = 0; i < inner.length; i++) {
      const ch = inner.charAt(i);
      if (inQuotes) {
        buf += ch;
        if (ch === quoteChar && inner.charAt(i - 1) !== "\\") {
          inQuotes = false;
        }
      } else if (ch === '"' || ch === "'") {
        inQuotes = true;
        quoteChar = ch;
        buf += ch;
      } else if (ch === ",") {
        if (buf.trim().length > 0) parts.push(parseTomlValue(buf));
        buf = "";
      } else {
        buf += ch;
      }
    }
    if (buf.trim().length > 0) parts.push(parseTomlValue(buf));
    return parts;
  }
  return trimmed;
}

/**
 * Parse `[mcp_servers.<name>]` sections (and `.env`, `.http_headers`, `.env_http_headers`)
 * from OpenAI Codex `config.toml` into a `mcpServers`-compatible map.
 */
export function parseCodexMcpToml(raw: string): Record<string, Record<string, unknown>> {
  const servers: Record<string, Record<string, unknown>> = {};
  let currentServer: string | null = null;
  let currentSubtable: string | null = null;

  for (const rawLine of raw.replace(/\r\n/g, "\n").split("\n")) {
    const line = stripTomlComment(rawLine).trim();
    if (line.length === 0) continue;

    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch?.[1]) {
      const path = sectionMatch[1].trim();
      const parts = path.split(".").map((p) => p.replace(/^["']|["']$/g, ""));
      if (parts[0] === "mcp_servers" && parts[1]) {
        currentServer = parts[1];
        currentSubtable = parts[2] ?? null;
        if (!servers[currentServer]) {
          servers[currentServer] = {};
        }
        if (currentSubtable && !servers[currentServer]?.[currentSubtable]) {
          (servers[currentServer] as Record<string, unknown>)[currentSubtable] = {};
        }
      } else {
        currentServer = null;
        currentSubtable = null;
      }
      continue;
    }

    if (!currentServer) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;

    const key = line
      .slice(0, eqIdx)
      .trim()
      .replace(/^["']|["']$/g, "");
    const value = parseTomlValue(line.slice(eqIdx + 1));

    const serverObj = servers[currentServer];
    if (!serverObj) continue;

    if (currentSubtable) {
      const sub = serverObj[currentSubtable] as Record<string, unknown>;
      sub[key] = value;
    } else {
      serverObj[key] = value;
    }
  }

  // Convert Codex bearer_token_env_var and env_http_headers into standard headers
  for (const serverObj of Object.values(servers)) {
    const headers: Record<string, string> = {
      ...((serverObj.http_headers as Record<string, string> | undefined) ?? {}),
    };
    if (typeof serverObj.bearer_token_env_var === "string") {
      headers.Authorization = `Bearer \${${serverObj.bearer_token_env_var}}`;
    }
    if (serverObj.env_http_headers && typeof serverObj.env_http_headers === "object") {
      for (const [hdr, envVar] of Object.entries(
        serverObj.env_http_headers as Record<string, string>,
      )) {
        headers[hdr] = `\${${envVar}}`;
      }
    }
    if (Object.keys(headers).length > 0) {
      serverObj.headers = headers;
    }
  }

  return servers;
}

function renderEnvValForToml(val: EnvValue): string {
  switch (val.kind) {
    case "env-passthrough":
      return `\${${val.varName}}`;
    case "variable-ref":
      return val.template;
    case "literal":
      return val.value;
  }
}

/** Serialize IR `McpServerConfig[]` into OpenAI Codex `[mcp_servers.<name>]` TOML. */
export function serializeCodexMcpToml(servers: McpServerConfig[]): string {
  const blocks: string[] = [];

  for (const server of servers) {
    const lines: string[] = [`[mcp_servers.${JSON.stringify(server.name)}]`];
    if (server.disabled) {
      lines.push("enabled = false");
    }

    if (server.transport.kind === "stdio") {
      lines.push(`command = ${JSON.stringify(server.transport.command)}`);
      if (server.transport.args.length > 0) {
        lines.push(`args = [${server.transport.args.map((a) => JSON.stringify(a)).join(", ")}]`);
      }
      if (server.transport.cwd) {
        lines.push(`cwd = ${JSON.stringify(server.transport.cwd)}`);
      }
      const envEntries = Object.entries(server.transport.env);
      if (envEntries.length > 0) {
        lines.push("", `[mcp_servers.${JSON.stringify(server.name)}.env]`);
        for (const [k, v] of envEntries) {
          lines.push(`${JSON.stringify(k)} = ${JSON.stringify(renderEnvValForToml(v))}`);
        }
      }
    } else {
      lines.push(`url = ${JSON.stringify(server.transport.url)}`);
      const headerEntries = Object.entries(server.transport.headers);
      if (headerEntries.length > 0) {
        lines.push("", `[mcp_servers.${JSON.stringify(server.name)}.http_headers]`);
        for (const [k, v] of headerEntries) {
          lines.push(`${JSON.stringify(k)} = ${JSON.stringify(renderEnvValForToml(v))}`);
        }
      }
    }

    blocks.push(lines.join("\n"));
  }

  return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : "";
}
