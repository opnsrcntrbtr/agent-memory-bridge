import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  EpisodicFact,
  MigrationBundle,
  ProjectContext,
  ProjectInstruction,
  ProjectReferenceDoc,
  Provenance,
} from "@agent-memory-bridge/ir";
import { toSlug } from "../../../parsers/slug.js";
import { sha256 } from "../../../safety/hash.js";
import { streamJsonArray } from "../../../streaming/json-array-stream.js";
import {
  type NormalizedConversation,
  type PreFilterOptions,
  type RawClaudeConversation,
  normalizeConversation,
  passesPreFilter,
} from "../../../streaming/prefilter.js";
import { openZipEntryStream, readZipEntryText } from "../../../streaming/zip-reader.js";
import type { ScanOptions, SourceAdapter } from "../../types.js";

const PARSER_VERSION = "0.1.0";

interface RawWebProject {
  uuid: string;
  name?: string;
  description?: string;
  prompt_template?: string;
  docs?: Array<{
    uuid?: string;
    filename?: string;
    content?: string;
    created_at?: string;
  }>;
}

interface RawWebMemories {
  conversations_memory?: string;
  project_memories?: Record<string, string>;
}

export interface ClaudeWebScanResult {
  bundle: MigrationBundle;
  conversations: NormalizedConversation[];
}

async function readArchiveEntryText(
  archivePath: string,
  isDir: boolean,
  entryName: string,
): Promise<string | null> {
  if (isDir) {
    try {
      return await readFile(join(archivePath, entryName), "utf8");
    } catch {
      return null;
    }
  }
  return readZipEntryText(archivePath, entryName);
}

/**
 * Scan a Claude Web export (`.zip` archive or extracted directory) into an IR `MigrationBundle`
 * plus ranked, sanitized `NormalizedConversation[]` ready for optional `--distill`.
 */
export async function scanClaudeWebExport(
  archivePath: string,
  preFilter: PreFilterOptions = {},
): Promise<ClaudeWebScanResult> {
  const startedAt = Date.now();
  const now = new Date().toISOString();
  const st = await stat(archivePath);
  const isDir = st.isDirectory();

  const projectContexts: ProjectContext[] = [];
  const episodicFacts: EpisodicFact[] = [];
  let totalBytesScanned = 0;

  const makeProv = (
    sourceScope: "user" | "project",
    sourcePath: string,
    content: string,
    projectId?: string,
  ): Provenance => {
    totalBytesScanned += Buffer.byteLength(content, "utf8");
    return {
      sourceSystem: "claude-web-export",
      sourceScope,
      sourcePath,
      projectId,
      extractedAt: now,
      contentHash: sha256(content),
      parserVersion: PARSER_VERSION,
    };
  };

  // 1. projects.json
  const projectsRaw = await readArchiveEntryText(archivePath, isDir, "projects.json");
  if (projectsRaw) {
    try {
      const projects = JSON.parse(projectsRaw) as RawWebProject[];
      if (Array.isArray(projects)) {
        for (const proj of projects) {
          const projectName = proj.name?.trim() || proj.uuid;
          const instructions: ProjectInstruction[] = [];
          const referenceDocs: ProjectReferenceDoc[] = [];

          if (proj.prompt_template && proj.prompt_template.trim().length > 0) {
            const tpl = proj.prompt_template.trim();
            instructions.push({
              id: `web-proj-inst-${proj.uuid}`,
              slug: toSlug(`${projectName}-instructions`),
              title: `${projectName} System Instructions`,
              content: tpl,
              trigger: "always_on",
              globs: [],
              importedPaths: [],
              isLocalOnly: false,
              byteSize: Buffer.byteLength(tpl, "utf8"),
              provenance: makeProv("project", `projects.json#${proj.uuid}`, tpl, proj.uuid),
            });
          }

          if (Array.isArray(proj.docs)) {
            for (const doc of proj.docs) {
              if (!doc.content) continue;
              const filename = doc.filename ?? `doc-${doc.uuid ?? "unknown"}.txt`;
              referenceDocs.push({
                id: `web-proj-doc-${doc.uuid ?? toSlug(filename)}`,
                filename,
                content: doc.content,
                byteSize: Buffer.byteLength(doc.content, "utf8"),
                provenance: makeProv(
                  "project",
                  `projects.json#${proj.uuid}/${filename}`,
                  doc.content,
                  proj.uuid,
                ),
              });
            }
          }

          projectContexts.push({
            id: `web-proj-${proj.uuid}`,
            projectName,
            description: proj.description?.trim() || undefined,
            instructions,
            referenceDocs,
            provenance: makeProv(
              "project",
              `projects.json#${proj.uuid}`,
              JSON.stringify(proj),
              proj.uuid,
            ),
          });
        }
      }
    } catch {
      // Ignore malformed projects.json
    }
  }

  // 2. memories.json
  const memoriesRaw = await readArchiveEntryText(archivePath, isDir, "memories.json");
  if (memoriesRaw) {
    try {
      const parsed = JSON.parse(memoriesRaw) as RawWebMemories;
      if (
        typeof parsed.conversations_memory === "string" &&
        parsed.conversations_memory.trim().length > 0
      ) {
        const memText = parsed.conversations_memory.trim();
        episodicFacts.push({
          id: "web-conversations-memory",
          kind: "user-profile",
          scope: "user",
          title: "Claude Web Account Memory",
          statement: memText,
          confidence: 1,
          recency: { observedAt: now },
          tags: ["claude-web", "memories.json"],
          entities: [],
          relations: [],
          distilled: false,
          provenance: makeProv("user", "memories.json#conversations_memory", memText),
        });
      }

      if (parsed.project_memories && typeof parsed.project_memories === "object") {
        for (const [projUuid, memText] of Object.entries(parsed.project_memories)) {
          if (typeof memText !== "string" || memText.trim().length === 0) continue;
          const clean = memText.trim();
          episodicFacts.push({
            id: `web-proj-memory-${toSlug(projUuid)}`,
            kind: "project-fact",
            scope: "project",
            projectRef: projUuid,
            title: `Claude Web Project Memory (${projUuid})`,
            statement: clean,
            confidence: 1,
            recency: { observedAt: now },
            tags: ["claude-web", "project-memory"],
            entities: [],
            relations: [],
            distilled: false,
            provenance: makeProv(
              "project",
              `memories.json#project_memories/${projUuid}`,
              clean,
              projUuid,
            ),
          });
        }
      }
    } catch {
      // Ignore malformed memories.json
    }
  }

  // 3. Stream conversations.json
  let conversationsScanned = 0;
  const kept: NormalizedConversation[] = [];
  const convStream = isDir
    ? createReadStream(join(archivePath, "conversations.json"))
    : await openZipEntryStream(archivePath, "conversations.json");

  if (convStream) {
    const nowDate = preFilter.now ?? new Date();
    for await (const rawConv of streamJsonArray<RawClaudeConversation>(convStream)) {
      conversationsScanned++;
      const normalized = normalizeConversation(rawConv, nowDate);
      if (!normalized) continue;
      if (!passesPreFilter(normalized, preFilter)) continue;
      kept.push(normalized);
    }
  }

  kept.sort((a, b) => b.score - a.score);
  const topKept = preFilter.topK && preFilter.topK > 0 ? kept.slice(0, preFilter.topK) : kept;

  const totalItems = projectContexts.length + episodicFacts.length;

  const bundle: MigrationBundle = {
    schemaVersion: "1.0.0",
    bundleId: randomUUID(),
    createdAt: now,
    generator: { name: "agent-memory-bridge", version: PARSER_VERSION },
    sourcesScanned: [
      {
        sourceSystem: "claude-web-export",
        location: archivePath,
        scannedAt: now,
        itemCount: totalItems,
      },
    ],
    globalPreferences: [],
    projectContexts,
    skillsAndWorkflows: [],
    subagents: [],
    mcpServers: [],
    episodicFacts,
    warnings: [],
    unconvertibleItems: [],
    redactions: [],
    stats: {
      totalItems,
      countsByType: {
        globalPreferences: 0,
        projectContexts: projectContexts.length,
        skillsAndWorkflows: 0,
        subagents: 0,
        mcpServers: 0,
        episodicFacts: episodicFacts.length,
        unconvertibleItems: 0,
      },
      totalBytesScanned,
      conversationsScanned,
      conversationsKept: topKept.length,
      durationMs: Date.now() - startedAt,
    },
  };

  return { bundle, conversations: topKept };
}

export class ClaudeWebZipSourceAdapter implements SourceAdapter {
  readonly id = "claude-web-export";
  readonly sourceSystem = "claude-web-export" as const;

  async detect(options: ScanOptions): Promise<boolean> {
    if (!options.archivePath) return false;
    try {
      await access(options.archivePath);
      return true;
    } catch {
      return false;
    }
  }

  async scan(options: ScanOptions): Promise<MigrationBundle> {
    if (!options.archivePath) {
      throw new Error("archivePath is required for ClaudeWebZipSourceAdapter");
    }
    const { bundle } = await scanClaudeWebExport(options.archivePath);
    return bundle;
  }
}
