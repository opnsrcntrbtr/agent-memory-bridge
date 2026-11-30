import { describe, expect, it } from "vitest";
import {
  maskSecretValue,
  redactSecrets,
  scanSecrets,
  shannonEntropy,
} from "../src/safety/secret-scanner.js";

describe("secret-scanner", () => {
  it("detects and redacts synthetic provider keys and credentials", () => {
    const antKey = ["sk", "ant", "api03", "FakeKeyMaterial1234567890ABCD"].join("-");
    const ghPat = ["ghp", "FakeGitHubToken1234567890abcdef"].join("_");
    const awsKey = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
    const googleKey = ["AIza", "SyFakeGoogleApiKey1234567890abcdefg"].join("");
    const jwt = [
      "eyJhbGciOiJIUzI1NiJ9",
      "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
      "FakeSignaturePart1234567890",
    ].join(".");

    const input = [
      `ANTHROPIC=${antKey}`,
      `GITHUB=${ghPat}`,
      `AWS=${awsKey}`,
      `GOOGLE=${googleKey}`,
      `JWT=${jwt}`,
      "Authorization: Bearer super_secret_bearer_token_value_12345",
      "DATABASE_URL=postgres://admin:supersecretpass99@db.example.com:5432/app",
    ].join("\n");

    const { redacted, findings } = redactSecrets(input);
    expect(findings.length).toBeGreaterThanOrEqual(7);
    expect(redacted).not.toContain(antKey);
    expect(redacted).not.toContain(ghPat);
    expect(redacted).not.toContain(awsKey);
    expect(redacted).not.toContain(googleKey);
    expect(redacted).not.toContain("supersecretpass99");
    expect(redacted).toContain("<REDACTED:ANTHROPIC_KEY>");
    expect(redacted).toContain("<REDACTED:GITHUB_TOKEN>");
    expect(redacted).toContain("<REDACTED:AWS_ACCESS_KEY>");
    expect(redacted).toContain("<REDACTED:GOOGLE_API_KEY>");
    expect(redacted).toContain("<REDACTED:JWT>");
    expect(redacted).toContain("<REDACTED:BEARER_TOKEN>");
    expect(redacted).toContain("<REDACTED:URL_PASSWORD>");
  });

  it("has zero false positives on UUIDs, git SHAs, SHA-256 digests, and ${VAR} refs", () => {
    const benign = [
      "bundle_id: 550e8400-e29b-41d4-a716-446655440000",
      "git_sha: 4b825dc642cb6eb9a060e54bf8d69288fbee4904",
      "sha256_digest: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "api_key: ${ANTHROPIC_API_KEY}",
      "config_path: /Users/dev/.gemini/config/plugins/imported-claude",
    ].join("\n");

    expect(scanSecrets(benign)).toEqual([]);
  });

  it("computes Shannon entropy and masks values safely", () => {
    expect(shannonEntropy("aaaaaaaaaaaaaaaaaaaa")).toBe(0);
    expect(shannonEntropy("aB9$xK2!mQ7@pL4#zR8^")).toBeGreaterThan(4.2);
    expect(maskSecretValue("secret123")).toBe("***REDACTED (len 9)***");
  });
});
