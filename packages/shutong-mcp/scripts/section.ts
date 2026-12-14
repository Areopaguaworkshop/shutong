import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { handlePaperAudit } from "../src/tools/audit.ts";
import { PAPER_ID_RE, paperDir, readPaper } from "../src/tools/paper-store.ts";

const [paperId, sectionId, input] = process.argv.slice(2);
if (!PAPER_ID_RE.test(paperId ?? "") || !PAPER_ID_RE.test(sectionId ?? "")) {
  throw new Error("Usage: node scripts/section.ts paper-id section-id [revision.json]");
}
readPaper(paperId);
const dir = path.join(paperDir(paperId), "sections", sectionId);
mkdirSync(dir, { recursive: true });
function evidenceDigests(claimIds: string[], analysisIds: string[]) {
  return Object.fromEntries([
    ...claimIds.map((id) => ["claims", id]),
    ...analysisIds.map((id) => ["analyses", id]),
  ].sort().map(([kind, id]) => {
    if (!PAPER_ID_RE.test(id)) throw new Error("Invalid evidence ID");
    const key = kind + "/" + id;
    return [key, createHash("sha256").update(readFileSync(path.join(paperDir(paperId), key + ".json"))).digest("hex")];
  }));
}
const current = readdirSync(dir).reduce((latest, filename) => {
  return /^\d+\.json$/.test(filename) ? Math.max(latest, Number(filename.slice(0, -5))) : latest;
}, 0);
if (!input) {
  if (!current) {
    console.log("null");
  } else {
    const saved = JSON.parse(readFileSync(path.join(dir, current + ".json"), "utf8"));
    const current_audit = await handlePaperAudit({
      paper_id: paperId, section_claim_ids: [...saved.claim_ids, ...saved.contrary_claim_ids],
    });
    let stale = true;
    try {
      stale = current_audit.status !== "ok" || JSON.stringify(saved.evidence_digests) !==
        JSON.stringify(evidenceDigests([...saved.claim_ids, ...saved.contrary_claim_ids], saved.analysis_ids));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    console.log(JSON.stringify({ ...saved, current_audit, stale }, null, 2));
  }
} else {
  const { base_revision, question, claim_ids, contrary_claim_ids, analysis_ids, gaps, sentences, review, draft_requested } =
    JSON.parse(readFileSync(input, "utf8"));
  if (base_revision !== current) throw new Error("Section revision has changed");
  if (typeof question !== "string" || !question.trim() ||
      ![claim_ids, contrary_claim_ids, analysis_ids].every((ids) =>
        Array.isArray(ids) && ids.every((id) => typeof id === "string" && PAPER_ID_RE.test(id))) ||
      !Array.isArray(gaps) || !gaps.every((gap) => typeof gap === "string")) {
    throw new Error("Expected question, claim_ids, contrary_claim_ids, analysis_ids and gaps");
  }
  const evidence_digests = evidenceDigests([...claim_ids, ...contrary_claim_ids], analysis_ids);
  const audit = await handlePaperAudit({ paper_id: paperId, section_claim_ids: [...claim_ids, ...contrary_claim_ids] });
  if (sentences !== undefined) {
    if (draft_requested !== true || audit.status !== "ok" || !Array.isArray(sentences) || !sentences.length ||
        !sentences.every((sentence) => typeof sentence?.text === "string" && sentence.text.trim() &&
          Array.isArray(sentence.claim_ids) && sentence.claim_ids.length &&
          sentence.claim_ids.every((id: string) => [...claim_ids, ...contrary_claim_ids].includes(id)))) {
      throw new Error("Draft sentences require passing evidence and linked section claims");
    }
    if (!Array.isArray(review) || !review.every((finding) => typeof finding === "string")) {
      throw new Error("Draft revisions require review findings");
    }
  }
  const record = { revision: current + 1, question, claim_ids, contrary_claim_ids, analysis_ids, gaps,
    sentences, review, audit, evidence_digests };
  if (current) {
    const saved = JSON.parse(readFileSync(path.join(dir, current + ".json"), "utf8"));
    const replay = JSON.parse(JSON.stringify({ ...record, revision: current }));
    if (isDeepStrictEqual(saved, replay)) {
      console.log(JSON.stringify(saved, null, 2));
      process.exit(0);
    }
  }
  mkdirSync(dir, { recursive: true });
  const temp = mkdtempSync(path.join(dir, ".write-"));
  try {
    const file = path.join(temp, "revision.json");
    writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
    try {
      linkSync(file, path.join(dir, record.revision + ".json"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error("Section revision has changed");
      }
      throw error;
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  console.log(JSON.stringify(record, null, 2));
}
