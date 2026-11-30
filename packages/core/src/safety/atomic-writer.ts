import { randomBytes } from "node:crypto";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";

export interface AtomicWriteOptions {
  /** POSIX file permissions (e.g. 0o600 for local MCP configs with secrets) */
  mode?: number;
}

/**
 * Write a file atomically using a sibling temp file, `fsync`, and `rename`.
 * Cleans up the temporary file if any step fails.
 */
export async function atomicWriteFile(
  targetPath: string,
  content: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const dir = dirname(targetPath);
  await mkdir(dir, { recursive: true });

  const suffix = `${process.pid}-${randomBytes(6).toString("hex")}`;
  const tmpPath = `${targetPath}.amb-tmp-${suffix}`;

  try {
    const handle = await open(tmpPath, "w", options.mode ?? 0o644);
    try {
      if (typeof content === "string") {
        await handle.writeFile(content, "utf8");
      } else {
        await handle.writeFile(content);
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmpPath, targetPath);
  } catch (err) {
    try {
      await unlink(tmpPath);
    } catch {
      // Ignore cleanup error if temp file was never created or already moved
    }
    throw err;
  }
}
