import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";

/** Extract the first non-heading paragraph from Markdown (max 200 chars) for description synthesis. */
export function extractFirstParagraph(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const paragraphLines: string[] = [];
  let inCodeFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (trimmed.startsWith("#")) {
      if (paragraphLines.length > 0) break;
      continue;
    }
    if (trimmed.length === 0) {
      if (paragraphLines.length > 0) break;
      continue;
    }
    paragraphLines.push(trimmed);
  }

  const text = paragraphLines.join(" ").replace(/\s+/g, " ").trim();
  if (text.length <= 200) return text;
  return `${text.slice(0, 197).trimEnd()}...`;
}

export interface ResolveImportsOptions {
  maxDepth?: number;
  homeDir?: string;
}

export interface ResolveImportsResult {
  content: string;
  importedPaths: string[];
  warnings: string[];
}

async function resolveImportsRecursive(
  markdown: string,
  baseDir: string,
  depth: number,
  maxDepth: number,
  homeDir: string,
  visited: Set<string>,
  importedPaths: string[],
  warnings: string[],
): Promise<string> {
  if (depth >= maxDepth) {
    return markdown;
  }

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const outLines: string[] = [];
  let inCodeFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
      outLines.push(line);
      continue;
    }
    if (inCodeFence) {
      outLines.push(line);
      continue;
    }

    // Strip inline code spans before scanning for @path references
    const withoutInlineCode = line.replace(/`[^`]*`/g, "");
    const importMatches = [
      ...withoutInlineCode.matchAll(/(?:^|\s)@((?:~\/|\.\.?\/|\/)[^\s,;)]+)/g),
    ];

    if (importMatches.length === 0) {
      outLines.push(line);
      continue;
    }

    outLines.push(line);
    for (const match of importMatches) {
      const rawRef = match[1]?.replace(/\\ /g, " ");
      if (!rawRef) continue;

      let resolvedPath: string;
      if (rawRef.startsWith("~/")) {
        resolvedPath = resolve(homeDir, rawRef.slice(2));
      } else if (isAbsolute(rawRef)) {
        resolvedPath = rawRef;
      } else {
        resolvedPath = resolve(baseDir, rawRef);
      }

      if (visited.has(resolvedPath)) {
        continue;
      }
      visited.add(resolvedPath);

      try {
        const importedRaw = await readFile(resolvedPath, "utf8");
        importedPaths.push(resolvedPath);
        const nested = await resolveImportsRecursive(
          importedRaw,
          dirname(resolvedPath),
          depth + 1,
          maxDepth,
          homeDir,
          visited,
          importedPaths,
          warnings,
        );
        outLines.push("", `<!-- Imported from ${rawRef} -->`, nested.trim());
      } catch {
        warnings.push(`Could not resolve @import path: ${rawRef}`);
      }
    }
  }

  return outLines.join("\n");
}

/**
 * Expand `@path/to/file` imports in `CLAUDE.md` up to `maxDepth` hops (default 5),
 * ignoring `@` mentions inside fenced or inline code blocks.
 */
export async function resolveClaudeImports(
  markdown: string,
  baseDir: string,
  options: ResolveImportsOptions = {},
): Promise<ResolveImportsResult> {
  const maxDepth = options.maxDepth ?? 5;
  const home = options.homeDir ?? homedir();
  const visited = new Set<string>();
  const importedPaths: string[] = [];
  const warnings: string[] = [];

  const content = await resolveImportsRecursive(
    markdown,
    baseDir,
    0,
    maxDepth,
    home,
    visited,
    importedPaths,
    warnings,
  );

  return { content, importedPaths, warnings };
}

/**
 * Rewrite Claude slash-command placeholders (`$ARGUMENTS`, `$1`, `$2`, `{{args}}`)
 * into natural-language instructions for Antigravity skills.
 */
export function rewriteClaudePlaceholders(markdown: string): {
  content: string;
  placeholders: Array<{ raw: string; rewritten: boolean }>;
} {
  const found: Array<{ raw: string; rewritten: boolean }> = [];
  let out = markdown;

  if (/\$ARGUMENTS\b/.test(out)) {
    found.push({ raw: "$ARGUMENTS", rewritten: true });
    out = out.replace(/\$ARGUMENTS\b/g, "the user's provided arguments");
  }

  if (/\{\{args\}\}/.test(out)) {
    found.push({ raw: "{{args}}", rewritten: true });
    out = out.replace(/\{\{args\}\}/g, "the user's provided arguments");
  }

  const positionalMatches = [...out.matchAll(/\$([1-9]\d*)\b/g)];
  for (const m of positionalMatches) {
    const raw = m[0];
    if (!found.some((f) => f.raw === raw)) {
      found.push({ raw, rewritten: true });
    }
  }
  out = out.replace(
    /\$([1-9]\d*)\b/g,
    (_full, num: string) => `argument #${num} provided by the user`,
  );

  return { content: out, placeholders: found };
}

function splitOversizedBlockByLines(block: string, maxBytes: number): string[] {
  const lines = block.split("\n");
  const chunks: string[] = [];
  let current = "";

  for (const line of lines) {
    const candidate = current.length === 0 ? line : `${current}\n${line}`;
    if (Buffer.byteLength(candidate, "utf8") <= maxBytes) {
      current = candidate;
      continue;
    }
    if (current.length > 0) {
      chunks.push(current);
      current = "";
    }
    if (Buffer.byteLength(line, "utf8") <= maxBytes) {
      current = line;
    } else {
      // Hard-slice single ultra-long line on character boundaries
      let sliceStart = 0;
      while (sliceStart < line.length) {
        let sliceEnd = line.length;
        while (
          sliceEnd > sliceStart + 1 &&
          Buffer.byteLength(line.slice(sliceStart, sliceEnd), "utf8") > maxBytes
        ) {
          sliceEnd = Math.floor((sliceStart + sliceEnd) / 2);
        }
        chunks.push(line.slice(sliceStart, sliceEnd));
        sliceStart = sliceEnd;
      }
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * Split Markdown exceeding `maxBytes` (default 22,000, safely below Antigravity's 24,000-byte cap)
 * along H2/H3 heading boundaries, falling back to line splits if a section is still too large.
 */
export function splitMarkdownByBytes(markdown: string, maxBytes = 22_000): string[] {
  if (Buffer.byteLength(markdown, "utf8") <= maxBytes) {
    return [markdown];
  }

  const sections = markdown.split(/(?=^#{2,3}\s+)/m).filter((s) => s.trim().length > 0);
  const chunks: string[] = [];
  let current = "";

  for (const section of sections) {
    if (Buffer.byteLength(section, "utf8") > maxBytes) {
      if (current.length > 0) {
        chunks.push(current.trim());
        current = "";
      }
      chunks.push(...splitOversizedBlockByLines(section.trim(), maxBytes));
      continue;
    }

    const candidate = current.length === 0 ? section : `${current}\n\n${section}`;
    if (Buffer.byteLength(candidate, "utf8") <= maxBytes) {
      current = candidate;
    } else {
      if (current.length > 0) {
        chunks.push(current.trim());
      }
      current = section;
    }
  }

  if (current.trim().length > 0) {
    chunks.push(current.trim());
  }

  return chunks;
}
