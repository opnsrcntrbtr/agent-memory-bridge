export type FrontmatterValue = string | boolean | string[];

export interface ParsedFrontmatter {
  data: Record<string, FrontmatterValue>;
  body: string;
  hasFrontmatter: boolean;
}

function unquote(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseInlineArray(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (inner.length === 0) return [];
  return inner
    .split(",")
    .map((item) => unquote(item))
    .filter((item) => item.length > 0);
}

/**
 * Parse YAML frontmatter delimited by `---` without requiring an external YAML parser.
 * Supports string scalars, booleans, inline `[a, b]` arrays, multiline `- item` lists,
 * and `>`/`>-`/`|`/`|-` block scalars.
 */
export function parseFrontmatter(raw: string): ParsedFrontmatter {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { data: {}, body: normalized, hasFrontmatter: false };
  }

  const endIdx = normalized.indexOf("\n---", 4);
  if (endIdx === -1) {
    return { data: {}, body: normalized, hasFrontmatter: false };
  }

  const fmBlock = normalized.slice(4, endIdx);
  const afterDelimiter = normalized.slice(endIdx + 4);
  const body = afterDelimiter.replace(/^\n+/, "");
  const lines = fmBlock.split("\n");
  const data: Record<string, FrontmatterValue> = {};

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      i++;
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) {
      i++;
      continue;
    }

    const key = line.slice(0, colonIdx).trim();
    const rawVal = line.slice(colonIdx + 1).trim();

    if (rawVal === ">" || rawVal === ">-" || rawVal === "|" || rawVal === "|-") {
      const isFolded = rawVal.startsWith(">");
      const blockLines: string[] = [];
      i++;
      while (i < lines.length) {
        const nextLine = lines[i] ?? "";
        if (/^\s+/.test(nextLine)) {
          blockLines.push(nextLine.trim());
          i++;
        } else if (nextLine.trim() === "") {
          blockLines.push("");
          i++;
        } else {
          break;
        }
      }
      const joined = isFolded
        ? blockLines.join(" ").replace(/\s+/g, " ").trim()
        : blockLines.join("\n").trim();
      data[key] = joined;
      continue;
    }

    if (rawVal === "") {
      const listItems: string[] = [];
      i++;
      while (i < lines.length) {
        const nextLine = lines[i] ?? "";
        const itemMatch = nextLine.match(/^\s*-\s+(.+)$/);
        if (itemMatch?.[1]) {
          listItems.push(unquote(itemMatch[1]));
          i++;
        } else if (nextLine.trim() === "") {
          i++;
        } else {
          break;
        }
      }
      data[key] = listItems.length > 0 ? listItems : "";
      continue;
    }

    if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
      data[key] = parseInlineArray(rawVal);
    } else if (rawVal === "true") {
      data[key] = true;
    } else if (rawVal === "false") {
      data[key] = false;
    } else {
      data[key] = unquote(rawVal);
    }
    i++;
  }

  return { data, body, hasFrontmatter: true };
}

function formatYamlString(val: string): string {
  if (/[:#[\]{}&*!|>'"%@`]/.test(val) || val.includes("\n") || val.trim() !== val) {
    return JSON.stringify(val);
  }
  return val;
}

/** Serialize frontmatter key-value pairs and Markdown body cleanly. */
export function serializeFrontmatter(
  data: Record<string, FrontmatterValue | undefined>,
  body: string,
): string {
  const entries = Object.entries(data).filter(
    (pair): pair is [string, FrontmatterValue] => pair[1] !== undefined,
  );

  if (entries.length === 0) {
    return `${body.trim()}\n`;
  }

  const lines: string[] = ["---"];
  for (const [key, value] of entries) {
    if (typeof value === "boolean") {
      lines.push(`${key}: ${value}`);
    } else if (Array.isArray(value)) {
      const rendered = value.map((item) => formatYamlString(item)).join(", ");
      lines.push(`${key}: [${rendered}]`);
    } else {
      lines.push(`${key}: ${formatYamlString(value)}`);
    }
  }
  lines.push("---");

  const trimmedBody = body.trim();
  return trimmedBody.length > 0
    ? `${lines.join("\n")}\n\n${trimmedBody}\n`
    : `${lines.join("\n")}\n`;
}
