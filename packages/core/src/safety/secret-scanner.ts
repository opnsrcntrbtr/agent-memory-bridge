export type SecretDetectorKind = "regex" | "entropy";

export interface SecretFinding {
  detector: SecretDetectorKind;
  ruleName: string;
  start: number;
  end: number;
  match: string;
  replacement: string;
}

interface RegexRule {
  name: string;
  pattern: RegExp;
  label: string;
}

const REGEX_RULES: readonly RegexRule[] = [
  {
    name: "anthropic-api-key",
    pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
    label: "ANTHROPIC_KEY",
  },
  {
    name: "openai-api-key",
    pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/g,
    label: "OPENAI_KEY",
  },
  {
    name: "github-token",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    label: "GITHUB_TOKEN",
  },
  {
    name: "github-fine-grained-pat",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
    label: "GITHUB_PAT",
  },
  {
    name: "google-api-key",
    pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    label: "GOOGLE_API_KEY",
  },
  {
    name: "aws-access-key-id",
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    label: "AWS_ACCESS_KEY",
  },
  {
    name: "slack-token",
    pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    label: "SLACK_TOKEN",
  },
  {
    name: "jwt-token",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    label: "JWT",
  },
  {
    name: "pem-private-key",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    label: "PRIVATE_KEY",
  },
  {
    name: "bearer-auth-header",
    pattern: /(Authorization\s*:\s*Bearer\s+)([A-Za-z0-9._~+/=-]{16,})/gi,
    label: "BEARER_TOKEN",
  },
  {
    name: "url-basic-auth",
    pattern: /([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]{6,})(@)/gi,
    label: "URL_PASSWORD",
  },
  {
    name: "generic-secret-assignment",
    pattern:
      /((?:api[_-]?key|auth[_-]?token|access[_-]?token|secret[_-]?key|client[_-]?secret|password)\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{16,})(["']?)/gi,
    label: "SECRET",
  },
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_SHA_REGEX = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i;
const SRI_HASH_REGEX = /^sha(?:256|384|512)-[A-Za-z0-9+/=]{32,}$/;
const PATH_LIKE_REGEX = /^(?:\/|~\/|\.\.?\/|[A-Za-z]:\\)/;

/** Compute Shannon entropy in bits per character. */
export function shannonEntropy(input: string): number {
  if (input.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of input) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / input.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isAllowlistedToken(token: string): boolean {
  if (UUID_REGEX.test(token)) return true;
  if (HEX_SHA_REGEX.test(token)) return true;
  if (SRI_HASH_REGEX.test(token)) return true;
  if (PATH_LIKE_REGEX.test(token)) return true;
  if (token.startsWith("${") && token.endsWith("}")) return true;
  return false;
}

const CONTEXT_ASSIGNMENT_REGEX =
  /(?:env|token|secret|key|password|credential|bearer|auth)[^\n:=]{0,30}[:=]\s*["']?([A-Za-z0-9._~+/=-]{20,})["']?/gi;

/** Scan text for secrets using high-precision regexes and context-gated Shannon entropy. */
export function scanSecrets(text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const occupiedRanges: Array<{ start: number; end: number }> = [];

  const overlaps = (start: number, end: number): boolean =>
    occupiedRanges.some((r) => start < r.end && end > r.start);

  for (const rule of REGEX_RULES) {
    rule.pattern.lastIndex = 0;
    for (const match of text.matchAll(rule.pattern)) {
      if (match.index === undefined) continue;

      let start = match.index;
      let end = start + match[0].length;
      let matchedText = match[0];

      // Capture-group rules preserve the key/prefix and redact only the secret value
      if (
        rule.name === "bearer-auth-header" ||
        rule.name === "url-basic-auth" ||
        rule.name === "generic-secret-assignment"
      ) {
        const prefix = match[1] ?? "";
        const secretPart = match[2] ?? "";
        if (secretPart.startsWith("${") && secretPart.endsWith("}")) {
          continue;
        }
        start = match.index + prefix.length;
        end = start + secretPart.length;
        matchedText = secretPart;
      }

      if (overlaps(start, end)) continue;

      occupiedRanges.push({ start, end });
      findings.push({
        detector: "regex",
        ruleName: rule.name,
        start,
        end,
        match: matchedText,
        replacement: `<REDACTED:${rule.label}>`,
      });
    }
  }

  CONTEXT_ASSIGNMENT_REGEX.lastIndex = 0;
  for (const match of text.matchAll(CONTEXT_ASSIGNMENT_REGEX)) {
    if (match.index === undefined) continue;
    const candidate = match[1];
    if (!candidate) continue;

    const offsetInMatch = match[0].indexOf(candidate);
    const start = match.index + offsetInMatch;
    const end = start + candidate.length;

    if (overlaps(start, end)) continue;
    if (isAllowlistedToken(candidate)) continue;
    if (shannonEntropy(candidate) <= 4.5) continue;

    occupiedRanges.push({ start, end });
    findings.push({
      detector: "entropy",
      ruleName: "high-entropy-secret",
      start,
      end,
      match: candidate,
      replacement: "<REDACTED:HIGH_ENTROPY>",
    });
  }

  return findings.sort((a, b) => a.start - b.start);
}

/** Replace all detected secrets in `text` with deterministic redaction markers. */
export function redactSecrets(text: string): {
  redacted: string;
  findings: SecretFinding[];
} {
  const findings = scanSecrets(text);
  if (findings.length === 0) {
    return { redacted: text, findings: [] };
  }

  let cursor = 0;
  let out = "";
  for (const f of findings) {
    out += text.slice(cursor, f.start);
    out += f.replacement;
    cursor = f.end;
  }
  out += text.slice(cursor);

  return { redacted: out, findings };
}

/** Mask a raw secret value for display in logs or diffs without revealing characters. */
export function maskSecretValue(value: string): string {
  return `***REDACTED (len ${value.length})***`;
}
