/**
 * Convert an arbitrary name/filename into a valid IR `SlugSchema` identifier:
 * lowercase, starting with `[a-z0-9]`, up to 64 chars of `[a-z0-9-_]`.
 */
export function toSlug(input: string): string {
  const normalized = input
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64);

  return normalized.length > 0 ? normalized : "item";
}
