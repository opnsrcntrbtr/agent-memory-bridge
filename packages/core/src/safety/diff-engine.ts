import { createTwoFilesPatch } from "diff";
import { redactSecrets } from "./secret-scanner.js";

export interface UnifiedDiffOptions {
  /** Mask detected secrets in the diff output (default: true) */
  maskSecrets?: boolean;
}

/** Generate a color-neutral unified diff patch, masking secrets by default. */
export function generateUnifiedDiff(
  filePath: string,
  beforeContent: string | null,
  afterContent: string,
  options: UnifiedDiffOptions = {},
): string {
  const mask = options.maskSecrets ?? true;
  const rawBefore = beforeContent ?? "";
  const rawAfter = afterContent;

  const before = mask ? redactSecrets(rawBefore).redacted : rawBefore;
  const after = mask ? redactSecrets(rawAfter).redacted : rawAfter;

  const oldHeader = beforeContent === null ? "/dev/null" : `a/${filePath}`;
  const newHeader = `b/${filePath}`;

  return createTwoFilesPatch(oldHeader, newHeader, before, after, "", "", {
    context: 3,
  });
}
