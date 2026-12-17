import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { sha256Hex } from "../contract/hash.ts";
import { canonicalizeText } from "../search/tokenize.ts";
import { errorPayload, getSearchIndex, runtimeConfig } from "./context.ts";

const run = promisify(execFile);
const hash = /^[a-f0-9]{64}$/;
type Hit = { source_id: string; node_id: string; page: number; text: string };
type Entry = {
  payload: {
    id: string;
    text: string;
    precision: string;
    locator: { node_id?: string; paragraph_id?: string; physical_page_index?: number; section_index?: number };
  };
};
type Evidence = {
  root: string;
  header: { version: number; kind: string; source_sha256: string };
  entries: Entry[];
};

function contained(root: string, candidate: string): string {
  const file = realpathSync(candidate);
  const relative = path.relative(realpathSync(root), file);
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("Source path is outside the permitted directory.");
  }
  return file;
}

function manifestFor(folder: string): { file: string; manifest: Evidence } | null {
  const { corpusRoot } = runtimeConfig();
  const candidate = path.join(corpusRoot, folder, "evidence-v1.json");
  if (!existsSync(candidate)) return null;
  const file = contained(corpusRoot, candidate);
  const manifest = JSON.parse(readFileSync(file, "utf8")) as Evidence;
  if (manifest.header?.version !== 1 || !hash.test(manifest.root) || !Array.isArray(manifest.entries)) {
    throw new Error("Unsupported source evidence manifest.");
  }
  return { file, manifest };
}

function occurrence(hit: Hit, manifest: Evidence): Entry | undefined {
  const text = canonicalizeText(hit.text);
  const entries = manifest.entries.filter(({ payload }) =>
    hash.test(payload.id) && canonicalizeText(payload.text) === text &&
    (payload.locator.physical_page_index !== undefined
      ? payload.locator.physical_page_index + 1 === hit.page
      : payload.locator.section_index === hit.page));
  const exact = entries.filter(({ payload }) => {
    const { locator } = payload;
    return locator.node_id === hit.node_id || Boolean(locator.paragraph_id &&
      hit.node_id === [hit.source_id, "p" + hit.page, locator.paragraph_id, sha256Hex(text).slice(0, 8)].join(":"));
  });
  const candidates = exact.length ? exact : entries;
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function attachSourceEvidence<T extends Hit>(
  hits: T[], index: Awaited<ReturnType<typeof getSearchIndex>>,
): T[] {
  const folders = index.db.prepare("SELECT folder FROM sources WHERE id = ?");
  const manifests = new Map<string, ReturnType<typeof manifestFor>>();
  return hits.map((hit) => {
    try {
      if (!manifests.has(hit.source_id)) {
        const row = folders.get(hit.source_id) as { folder: string } | undefined;
        manifests.set(hit.source_id, row ? manifestFor(row.folder) : null);
      }
      const stored = manifests.get(hit.source_id);
      const entry = stored && occurrence(hit, stored.manifest);
      if (entry) {
        return { ...hit, source_evidence: {
          occurrence_id: entry.payload.id,
          precision: entry.payload.precision,
          declared_root: stored.manifest.root,
          source_sha256: stored.manifest.header.source_sha256,
        } };
      }
    } catch {
      // Legacy and unreadable evidence must not break search.
    }
    return hit;
  });
}

export async function openPassage(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { source_id, node_id, trusted_root } = args;
  if (typeof source_id !== "string" || typeof node_id !== "string" ||
      typeof trusted_root !== "string" || !hash.test(trusted_root)) {
    return errorPayload("invalid_input", "Supply the search hit source_id and node_id and a separately pinned trusted_root.");
  }
  const index = await getSearchIndex();
  const rows = index.db.prepare(
    "SELECT n.source_id, n.node_id, n.page, n.text, s.folder FROM nodes n JOIN sources s ON s.id = n.source_id WHERE n.source_id = ? AND n.node_id = ? LIMIT 2",
  ).all(source_id, node_id) as (Hit & { folder: string })[];
  if (rows.length !== 1) return errorPayload("passage_unavailable", "This passage does not resolve to one indexed occurrence.");
  const hit = rows[0];
  let stored: ReturnType<typeof manifestFor>;
  try {
    stored = manifestFor(hit.folder);
  } catch {
    return errorPayload("evidence_invalid", "The source evidence manifest is invalid.");
  }
  if (!stored) return errorPayload("evidence_unavailable", "Re-ingest the source in full mode to create source evidence.");
  if (stored.manifest.root !== trusted_root) {
    return errorPayload("evidence_version_mismatch", "The record declares a different evidence root.");
  }
  const entry = occurrence(hit, stored.manifest);
  if (!entry) return errorPayload("evidence_ambiguous", "No unique source occurrence matches the passage.");
  const { corpusRoot, storageDir } = runtimeConfig();
  const record = path.dirname(stored.file);
  let original: string;
  try {
    if (stored.manifest.header.kind === "url_article") {
      original = contained(corpusRoot, path.join(record, "source.html"));
    } else {
      const sourceRoot = process.env.SHUTONG_EVIDENCE_SOURCE_ROOT;
      if (!sourceRoot) return errorPayload("source_root_required", "Set SHUTONG_EVIDENCE_SOURCE_ROOT to the directory containing the original PDFs.");
      const documentPath = contained(corpusRoot, path.join(record, "document.json"));
      const document = JSON.parse(readFileSync(documentPath, "utf8"));
      const sourcePath: unknown = document.metadata?.source_path;
      if (typeof sourcePath !== "string" || path.extname(sourcePath).toLowerCase() !== ".pdf") {
        return errorPayload("source_unavailable", "The original PDF path is missing from the record.");
      }
      original = contained(sourceRoot, sourcePath);
    }
  } catch {
    return errorPayload("source_unavailable", "The original source is missing or outside the configured directory.");
  }
  const viewer = path.resolve(import.meta.dirname, "../../scripts/evidence.py");
  const parent = path.join(storageDir, "evidence-views");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const directory = mkdtempSync(path.join(parent, "passage-"));
  const output = path.join(directory, "index.html");
  try {
    await run(process.env.SHUTONG_EVIDENCE_PYTHON || "python3",
      [viewer, stored.file, original, trusted_root, entry.payload.id, output],
      { timeout: 30_000, maxBuffer: 32 * 1024 });
  } catch {
    rmSync(directory, { recursive: true, force: true });
    return errorPayload("render_failed", "Could not verify or render the original source. Check its bytes and the configured PyMuPDF environment.");
  }
  return { status: "ok", path: output, source_id, node_id, occurrence_id: entry.payload.id,
    precision: entry.payload.precision, verified_root: trusted_root };
}
