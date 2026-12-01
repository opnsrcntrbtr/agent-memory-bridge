#!/usr/bin/env node
import { cp, mkdir, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES_ROOT = join(REPO_ROOT, "fixtures");
const DEMO_HOME = "/tmp/amb-demo-home";
const DEMO_WORKSPACE = join(DEMO_HOME, "workspace");

async function main() {
  await rm(DEMO_HOME, { recursive: true, force: true });
  await mkdir(DEMO_HOME, { recursive: true });

  // 1. Claude Code global + auto-memory
  await cp(join(FIXTURES_ROOT, "claude-code", "global"), join(DEMO_HOME, ".claude"), {
    recursive: true,
  });
  await rename(join(DEMO_HOME, ".claude", ".claude.json"), join(DEMO_HOME, ".claude.json"));
  await cp(
    join(FIXTURES_ROOT, "claude-code", "auto-memory"),
    join(DEMO_HOME, ".claude", "projects", "-tmp-amb-demo-home-workspace", "memory"),
    { recursive: true },
  );

  // 2. Claude Desktop
  const desktopDir = join(DEMO_HOME, "Library", "Application Support", "Claude");
  await mkdir(desktopDir, { recursive: true });
  await cp(join(FIXTURES_ROOT, "claude-desktop"), desktopDir, { recursive: true });

  // 3. Project workspace
  await cp(join(FIXTURES_ROOT, "claude-code", "project"), DEMO_WORKSPACE, {
    recursive: true,
  });

  // 4. Empty Antigravity + Codex target dirs so TCC badges show Ready
  await mkdir(join(DEMO_HOME, ".gemini", "config"), { recursive: true });
  await mkdir(join(DEMO_HOME, ".codex"), { recursive: true });

  process.stdout.write(`Demo HOME ready: ${DEMO_HOME}\nDemo Workspace:  ${DEMO_WORKSPACE}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
