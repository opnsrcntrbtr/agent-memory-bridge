function expandSimpleBraces(pattern: string): string[] {
  const match = pattern.match(/\{([^{}]+)\}/);
  if (!match?.[1]) {
    return [pattern];
  }
  const options = match[1]
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const results: string[] = [];
  for (const opt of options) {
    const expanded = pattern.replace(match[0], opt);
    results.push(...expandSimpleBraces(expanded));
  }
  return results;
}

function prefixWorkspaceGlob(pattern: string): string {
  const trimmed = pattern.trim();
  if (trimmed.startsWith("**/") || trimmed.startsWith("/")) {
    return trimmed;
  }
  if (trimmed.startsWith("./")) {
    return `**/${trimmed.slice(2)}`;
  }
  return `**/${trimmed}`;
}

/**
 * Normalize globs for Antigravity `.agents/rules/*.md`:
 * expand `{a,b}` braces, prefix workspace-relative patterns with double-star slash,
 * deduplicate, and join as a single comma-separated string.
 */
export function normalizeAntigravityGlobs(globs: string[]): string {
  const out = new Set<string>();
  for (const raw of globs) {
    for (const expanded of expandSimpleBraces(raw.trim())) {
      if (expanded.length === 0) continue;
      out.add(prefixWorkspaceGlob(expanded));
    }
  }
  return [...out].join(", ");
}
