import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse as parseYaml } from "yaml";
import { safeDump } from "../src/contract/pyyaml.ts";
import { serializeNote } from "../src/tools/note-yaml.ts";

interface Golden {
  input: unknown;
  expected: string;
}

const golden = JSON.parse(
  readFileSync(new URL("./fixtures/note-frontmatter-golden.json", import.meta.url), "utf8"),
) as Golden[];

test("safeDump matches PyYAML safe_dump note frontmatter bytes", () => {
  for (const entry of golden) {
    assert.equal(safeDump(entry.input), entry.expected, JSON.stringify(entry.input));
  }
});

test("serializeNote wraps PyYAML frontmatter and body", () => {
  const metadata = { source_id: "a", tags: ["x", "y"], verified: false };
  const text = serializeNote(metadata, "\n## Claim\n\nc\n");
  assert.equal(
    text,
    "---\nsource_id: a\ntags:\n- x\n- y\nverified: false\n---\n\n## Claim\n\nc\n",
  );
  assert.deepEqual(parseYaml(text.slice(4, text.indexOf("\n---\n", 3))), metadata);
});
