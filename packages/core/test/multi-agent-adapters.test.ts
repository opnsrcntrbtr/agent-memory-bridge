import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AdapterRegistry,
  CodexSourceAdapter,
  CodexTargetAdapter,
  CursorSourceAdapter,
  CursorTargetAdapter,
  type SourceAdapter,
  WindsurfSourceAdapter,
  WindsurfTargetAdapter,
  applyPlan,
  createDefaultRegistry,
} from "../src/index.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "amb-multi-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Multi-agent bidirectional adapters & AdapterRegistry SDK", () => {
  it("supports Cursor .mdc + mcp.json round-trip", async () => {
    const root = await makeTempDir();
    const homeDir = join(root, "home");
    const ws = join(root, "ws");
    await mkdir(join(ws, ".cursor", "rules"), { recursive: true });
    await writeFile(
      join(ws, ".cursor", "rules", "react.mdc"),
      "---\ndescription: React rules\nglobs: src/**/*.tsx\nalwaysApply: false\n---\n\nUse functional components.\n",
      "utf8",
    );
    await writeFile(
      join(ws, ".cursor", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          github: { command: "npx", args: ["-y", "mcp-github"], env: { TOKEN: "${env:GH_TOKEN}" } },
        },
      }),
      "utf8",
    );

    const source = new CursorSourceAdapter();
    expect(await source.detect({ homeDir, workspaceRoot: ws })).toBe(true);
    const bundle = await source.scan({ homeDir, workspaceRoot: ws });
    expect(bundle.projectContexts[0]?.instructions[0]?.trigger).toBe("glob");
    expect(bundle.mcpServers[0]?.variables.map((v) => v.name)).toEqual(["GH_TOKEN"]);

    const outRoot = join(root, "out");
    const plan = await new CursorTargetAdapter().plan(bundle, { targetRoot: outRoot });
    await applyPlan(plan, { stateDir: join(root, "state"), dryRun: false });

    const emittedMdc = await readFile(
      join(outRoot, ".cursor", "rules", "imported-react.mdc"),
      "utf8",
    );
    expect(emittedMdc).toContain("Use functional components.");
    const emittedMcp = await readFile(join(outRoot, ".cursor", "mcp.json"), "utf8");
    expect(emittedMcp).toContain("${env:GH_TOKEN}");
  });

  it("supports Windsurf rules + workflows round-trip", async () => {
    const root = await makeTempDir();
    const homeDir = join(root, "home");
    const ws = join(root, "ws");
    await mkdir(join(ws, ".windsurf", "rules"), { recursive: true });
    await mkdir(join(ws, ".windsurf", "workflows"), { recursive: true });
    await writeFile(
      join(ws, ".windsurf", "rules", "style.md"),
      "---\ntrigger: always_on\n---\n\nKeep functions small.\n",
      "utf8",
    );
    await writeFile(
      join(ws, ".windsurf", "workflows", "ship.md"),
      "---\ndescription: Ship release\n---\n\nRun verify then tag.\n",
      "utf8",
    );

    const source = new WindsurfSourceAdapter();
    expect(await source.detect({ homeDir, workspaceRoot: ws })).toBe(true);
    const bundle = await source.scan({ homeDir, workspaceRoot: ws });
    expect(bundle.skillsAndWorkflows[0]?.kind).toBe("workflow");

    const outRoot = join(root, "out");
    const plan = await new WindsurfTargetAdapter().plan(bundle, { targetRoot: outRoot });
    await applyPlan(plan, { stateDir: join(root, "state"), dryRun: false });

    const wf = await readFile(join(outRoot, ".windsurf", "workflows", "imported-ship.md"), "utf8");
    expect(wf).toContain("Run verify then tag.");
  });

  it("supports Codex config.toml (bearer_token_env_var) + AGENTS.md round-trip", async () => {
    const root = await makeTempDir();
    const homeDir = join(root, "home");
    const ws = join(root, "ws");
    await mkdir(join(homeDir, ".codex"), { recursive: true });
    await mkdir(ws, { recursive: true });

    await writeFile(
      join(homeDir, ".codex", "config.toml"),
      [
        '[mcp_servers."remote_api"]',
        'url = "https://mcp.example.invalid/mcp"',
        'bearer_token_env_var = "CODEX_API_KEY"',
      ].join("\n"),
      "utf8",
    );
    await writeFile(join(ws, "AGENTS.md"), "# Repo Rules\nAlways test.\n", "utf8");

    const source = new CodexSourceAdapter();
    expect(await source.detect({ homeDir, workspaceRoot: ws })).toBe(true);
    const bundle = await source.scan({ homeDir, workspaceRoot: ws });
    expect(bundle.mcpServers[0]?.variables.map((v) => v.name)).toEqual(["CODEX_API_KEY"]);

    const outRoot = join(root, "out");
    const plan = await new CodexTargetAdapter().plan(bundle, { targetRoot: outRoot });
    await applyPlan(plan, { stateDir: join(root, "state"), dryRun: false });

    const agentsMd = await readFile(join(outRoot, "AGENTS.md"), "utf8");
    expect(agentsMd).toContain("Always test.");
    const toml = await readFile(join(outRoot, ".codex", "config.toml"), "utf8");
    expect(toml).toContain('[mcp_servers."remote_api"]');
    expect(toml).toContain("Bearer ${CODEX_API_KEY}");
  });

  it("allows registering external third-party adapters via AdapterRegistry", () => {
    const registry = createDefaultRegistry();
    expect(registry.listSources().length).toBe(6);
    expect(registry.listTargets().length).toBe(5);

    const customRegistry = new AdapterRegistry();
    const customSource: SourceAdapter = {
      id: "custom-agent",
      sourceSystem: "claude-code",
      detect: async () => false,
      scan: async () => {
        throw new Error("not used");
      },
    };
    customRegistry.registerSource(customSource);
    expect(customRegistry.getSource("custom-agent")).toBe(customSource);
  });
});
