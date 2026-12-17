import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { canonicalJsonDumps, sha256Hex } from "../src/contract/hash.ts";

test("search can open a source passage only against its pinned evidence root", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "shutong-evidence-"));
  const folder = path.join(dir, "record");
  mkdirSync(folder);
  const text = "A scholarly paragraph in the source snapshot.";
  const snapshot = "<p>" + text + "</p>";
  const header = { version: 1, kind: "url_article", source_sha256: sha256Hex(snapshot) };
  const payload = {
    id: "a".repeat(64), text, precision: "text",
    locator: { paragraph_id: "p1_1", section_index: 1 },
  };
  const leaf = sha256Hex(canonicalJsonDumps(["leaf", payload]));
  const root = sha256Hex(canonicalJsonDumps(["evidence-v1", header, leaf]));
  const write = (name: string, value: unknown) =>
    writeFileSync(path.join(folder, name), JSON.stringify(value));
  write("csl.json", { id: "evidence-test", title: "Evidence fixture" });
  write("document.json", { structure: { pages: [{ page_number: 1, paragraphs: [{ paragraph_id: "p1_1", text }] }] } });
  write("evidence-v1.json", { root, header, entries: [{ payload, proof: [] }] });
  writeFileSync(path.join(folder, "source.html"), snapshot);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve(import.meta.dirname, "../src/index.ts")],
    cwd: dir,
    env: { ...process.env, SHUTONG_CORPUS_ROOT: dir, SHUTONG_STORAGE_DIR: path.join(dir, "storage") },
    stderr: "pipe",
  });
  const client = new Client({ name: "evidence-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const search = await call("shutong_search", { query: "scholarly", library_wide: true });
    assert.equal(search.results.length, 1);
    const hit = search.results[0];
    assert.equal(hit.source_evidence.declared_root, root);
    const request = { source_id: hit.source_id, node_id: hit.node_id, trusted_root: root };
    const wrong = await call("shutong_open_passage", { ...request, trusted_root: "f".repeat(64) });
    assert.equal(wrong.error_code, "evidence_version_mismatch");
    const opened = await call("shutong_open_passage", request);
    assert.equal(opened.verified_root, root);
    assert.ok(readFileSync(opened.path, "utf8").includes("<mark>" + text + "</mark>"));
    writeFileSync(path.join(folder, "source.html"), "<p>Changed source.</p>");
    assert.equal((await call("shutong_open_passage", request)).error_code, "render_failed");
  } finally {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
