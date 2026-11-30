import { createHash } from "node:crypto";
import type { Sha256 } from "@agent-memory-bridge/ir";

/** Compute a deterministic `sha256:<hex>` digest for string or binary content. */
export function sha256(content: string | Uint8Array): Sha256 {
  const digest = createHash("sha256").update(content).digest("hex");
  return `sha256:${digest}`;
}
