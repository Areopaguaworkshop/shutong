import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [policyPath] = process.argv.slice(2);
if (!policyPath) throw new Error("Usage: node scripts/retrieval-trial.ts policy.json");
const policy = JSON.parse(readFileSync(policyPath, "utf8"));
const { baseline, candidate, corpus, judgments, heldOut, ledger, target, maxLatencyMs, maxTrials } = policy;
if (![baseline, candidate, corpus, judgments, heldOut, ledger].every((v) => typeof v === "string") ||
    !["recall_at_10", "ndcg_at_10", "matchingSpans"].includes(target) ||
    !Number.isFinite(maxLatencyMs) || maxLatencyMs <= 0 || !Number.isInteger(maxTrials) || maxTrials < 1) {
  throw new Error("Invalid trial policy");
}
const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
function corpusDigest() {
  const files = readdirSync(corpus, { recursive: true, withFileTypes: true });
  return hash(JSON.stringify(files.filter((file) => file.isFile()).map((file) => {
    const filename = path.join(file.parentPath, file.name);
    return [path.relative(corpus, filename), hash(readFileSync(filename))];
  }).sort()));
}
const inputs = () => ({
  corpus: corpusDigest(),
  judgments: hash(readFileSync(judgments)),
  heldOut: hash(readFileSync(heldOut)),
  evaluator: hash(readFileSync(new URL("../src/search/bench.ts", import.meta.url))),
});
const snapshot = inputs();
if (snapshot.judgments === snapshot.heldOut) throw new Error("Use distinct held-out judgments");
function revision(dir: string) {
  if (execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" }).trim()) {
    throw new Error("Trial checkouts must be clean");
  }
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

const revisions = { baseline: revision(baseline), candidate: revision(candidate) };
const series = hash(JSON.stringify({ snapshot, baseline: revisions.baseline, target, maxLatencyMs }));
const history = readFileSync(ledger, { encoding: "utf8", flag: "a+" }).trim();
if (history && history.split("\n").filter((line) => JSON.parse(line).series === series).length >= maxTrials) {
  throw new Error("Trial limit reached");
}
const temp = mkdtempSync(path.join(tmpdir(), "shutong-trial-"));
function run(checkout: string, fixture: string) {
  const output = execFileSync(process.execPath, [new URL("../src/search/bench.ts", import.meta.url).pathname], {
    timeout: 120_000,
    encoding: "utf8",
    env: { ...process.env, SHUTONG_BENCH_TARGET: path.resolve(checkout, "packages/shutong-mcp/src/search"),
      SHUTONG_CORPUS: path.resolve(corpus), SHUTONG_INDEX_DB: path.join(temp, "index.sqlite"),
      SHUTONG_SEARCH_EVALUATION: path.resolve(fixture) },
  });
  const rows = output.split("\n").filter((line) => line.startsWith('{"query":')).map((line) => JSON.parse(line)).filter((row) => row.passages);
  if (!rows.length) throw new Error("Evaluation returned no judgments");
  return rows;
}
const relevance = (rows: ReturnType<typeof run>) => rows.map(({ passages }) =>
  [passages.recall_at_10, passages.ndcg_at_10, passages.matchingSpans]);
function compare(reference: ReturnType<typeof run>, proposal: ReturnType<typeof run>, improve: boolean) {
  const scores = proposal.map((row) => row.passages[target] ?? 0);
  const previous = reference.map((row) => row.passages[target] ?? 0);
  return proposal.length === reference.length && proposal.every((row, i) =>
    row.passages.ms <= maxLatencyMs && scores[i] >= previous[i] &&
    row.passages.matchingSpans >= reference[i].passages.matchingSpans) &&
    (!improve || scores.some((score, i) => score > previous[i]));
}
try {
  const reference = run(baseline, judgments);
  if (JSON.stringify(relevance(reference)) !== JSON.stringify(relevance(run(baseline, judgments)))) {
    throw new Error("Baseline relevance changed on replay");
  }
  const proposal = run(candidate, judgments);
  const control = run(baseline, heldOut);
  const held = run(candidate, heldOut);
  if (JSON.stringify(inputs()) !== JSON.stringify(snapshot) ||
      revision(baseline) !== revisions.baseline || revision(candidate) !== revisions.candidate) {
    throw new Error("Trial inputs changed during evaluation");
  }
  const status = compare(reference, proposal, true) && compare(control, held, false) ? "keep" : "discard";
  appendFileSync(ledger, JSON.stringify({ series, revisions, snapshot, status, reference, proposal, control, held }) + "\n");
  console.log(status);
} catch (error) {
  appendFileSync(ledger, JSON.stringify({ series, revisions, snapshot, status: "crash", error: String(error instanceof Error ? error.message.split("\n")[0] : error) }) + "\n");
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
