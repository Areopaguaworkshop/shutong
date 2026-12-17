# @ephremyuan/shutong

TypeScript MCP server for Shutong: 26 tools for a local, citation-verified
scholarly corpus, backed by SQLite FTS5 and citeindex artifacts.

Source intake calls the CiteIndex CLI. Note frontmatter is written in TypeScript with PyYAML-compatible bytes, so existing note digests stay identical.

## Install

```bash
npm install -g @ephremyuan/shutong
# or run without installing
npx @ephremyuan/shutong --help

# Prerequisites
pip install citeindex          # latest compatible; no version pin
shutong-mcp doctor
```

Requirements:

- Node.js ≥24
- `citeindex` on PATH (or `SHUTONG_CITEINDEX_BIN`)
- an LLM endpoint for local PDF metadata extraction (`SHUTONG_LLM_MODEL`)

## Host setup

```bash
shutong-mcp install --host opencode
shutong-mcp install --host claude
shutong-mcp install --host codex
shutong-mcp install --host pi
```

Each install backs up the existing config and records it in
`~/.shutong/mcp-install.json`. Roll back with:

```bash
shutong-mcp rollback
```

Hermes is instruction-only:

```bash
shutong-mcp install --host hermes
```

See [CUTOVER.md](CUTOVER.md) for the host sequence.

## Tools

| Area | Tools |
|---|---|
| Research | `shutong_search`, `shutong_corpus`, `shutong_verify`, `shutong_status` |
| Citations | `shutong_citation`, `shutong_bibliography_search`, `shutong_bibliography_source_catalog` |
| State | `shutong_state_wake_up`, `shutong_state_snapshot`, `shutong_state_record_session`, `shutong_memory` |
| Paper | `shutong_paper_status`, `shutong_paper_audit`, `shutong_paper_use`, `shutong_paper_export_docx` |
| Bibliography/source writes | `shutong_bibliography`, `shutong_source` |
| Text analysis | `shutong_analysis` |
| Workspace | `shutong_workspace` |
| Outreach | `shutong_outreach`, `shutong_verifier_report` |
| Evidence | `shutong_note`, `shutong_claim` |
| Ingest | `shutong_ingest`, `shutong_ingest_status`, `shutong_delete_document` |

`citation.render` is a TS-native Chicago author-date formatter, not citeproc-js.
`shutong_analysis` covers concordance, collocations, quotation, text reuse and
digest-bound contextual-sentiment records.

## Search

The search index is a derived SQLite database:

- `sources` — one row per citeindex record
- `nodes` — searchable nodes, original text plus segmented tokens
- `nodes_fts` — contentless FTS5 index, `rowid = nodes.id`
- `index_meta` — schema version, corpus hash, build timestamp

Measured on the current 280-document / 98,664-node corpus:

| Metric | Result |
|---|---:|
| Build | 6.4 s |
| Database | 128.9 MB |
| BM25 query | 0.5–4.7 ms |
| Regex scan | ~200 ms |

The index is rebuilt from artifacts and can be deleted at any time. Citeindex
JSON and Merkle artifacts remain the source of truth.

## Quality

```bash
npm run quality
```

| Gate | Result |
|---|---|
| Chinese hit@10 | 20/20 |
| English p50 Jaccard@10 vs Python BM25 | 0.818 |
| Tool registration | 26/26 |
| Merkle roots | 280/280 |
| Jieba/Intl token overlap | 0.913 |

See [QUALITY.md](QUALITY.md) for caveats, including the regression-baseline
status of the Chinese labels.

## Configuration

| Variable | Purpose |
|---|---|
| `SHUTONG_CORPUS_ROOT` | corpus root (default `corpus`) |
| `SHUTONG_STORAGE_DIR` | `.shutong` state directory |
| `SHUTONG_INDEX_DB` | SQLite path (default `<storage>/search.sqlite`) |
| `SHUTONG_SKIP_INDEX=1` | open an existing index without rebuilding |
| `SHUTONG_CITEINDEX_BIN` | override the citeindex CLI |
| `SHUTONG_LLM_MODEL` | provider-qualified model passed to ingest |
| `SHUTONG_RETRIEVAL_PYTHON` | Python used for the optional `retrieve.py` worker (default `python3`) |

## Development

```bash
npm test
npm run typecheck
npm run build
npm run quality
npm pack --dry-run
```

`prepack` rebuilds `dist/`; the tarball contains `dist/`, `tools.generated.json`,
`README.md`, `CHANGELOG.md`, `CUTOVER.md`, `QUALITY.md` and `LICENSE`.

## Known limitations

- Chinese relevance labels are a regression baseline, not an independent study.
- Custom bibliography adapters (catalogue, OAI-PMH, publisher) are deferred.
- `@node-rs/jieba` is comparison-only; production uses `Intl.Segmenter`.
- Analysis uses JavaScript UTF-16 offsets; astral Han spans may differ from Python.
- Note frontmatter reproduces PyYAML output in TypeScript for byte-identical digests.
  Floats are best-effort; note metadata does not use them.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

MIT

## Passage search

Use `shutong_search` with one of these payloads.

```json
{"mode":"passages","intent":"topic","query":"How do early Christian writers describe hospitality?","top_k":10}
```

```json
{"mode":"passages","intent":"quotation","query":"I was a stranger and you welcomed me"}
```

```json
{"mode":"passages","intent":"parallel","seed":{"source_id":"edition-id","node_id":"passage-id"}}
```

Results contain original text, adjacent text, source and node IDs, available
locators, CSL metadata, Chicago citations and match details. Parallel matches
include spans on both sides. Search defaults to the active paper when present.
Use `source_ids` to narrow the scope. Use `library_wide: true` to explicitly
search the library when a paper is active. An explicit paper ID takes precedence.

Topic search combines SQLite BM25 and local BGE-M3 by reciprocal rank.
Quotation and parallel searches prioritize literal spans and use Passim to find
related wording. Results identify the methods used and report unavailable
methods in `warnings`. A Passim match identifies overlapping wording for review.

- For Passim, install Java and [Passim](https://github.com/dasmiq/passim). Set
  `SHUTONG_PASSIM_BIN` to its absolute path if needed. Each call aligns its
  query against the scoped passages using local Spark.
- For BGE-M3, install [FlagEmbedding](https://github.com/FlagOpen/FlagEmbedding)
  in a local Python environment. Set `SHUTONG_RETRIEVAL_PYTHON` to that
  interpreter, `SHUTONG_BGE_MODEL` to a local BGE-M3 model directory, and
  `SHUTONG_BGE_REVISION` to the installed model revision. First use embeds
  uncached passages in batches and persists vectors in `embedding-cache.sqlite`.

Search results can be cited directly. To export a draft, supply its Markdown
and `draft_requested: true` to `shutong_paper_export_docx`. Existing note and
claim files can be read from their paper's `notes/` and `claims/` directories.

To compare ranked passage search against BM25, set `SHUTONG_SEARCH_EVALUATION`
to a JSON array of queries with `language`, optional `intent`, and
`relevant` entries containing `source_id`, `node_id`, and optional
expected `span`. Run `npm run bench` with `SHUTONG_CORPUS` set to the
judged corpus. The report includes recall and nDCG at ten, latency,
and exact span matches for each query.

### Compare retrieval revisions

Run `node packages/shutong-mcp/scripts/retrieval-trial.ts policy.json` from the
repository root. The policy supplies clean checkout paths in `baseline` and
`candidate`, and paths to `corpus`, `judgments`, `heldOut`, and the JSONL
`ledger`. Install dependencies in both checkouts. Use the same evaluation
fixture format as the search benchmark. Set `target` to `recall_at_10`,
`ndcg_at_10`, or `matchingSpans`. Set `maxLatencyMs` per query and
`maxTrials` per series. Run trials serially against a fixed evaluation corpus.
A keep decision requires an improvement on at least one development query,
no target or exact span loss on any query, and compliance with the latency
budget on both fixtures. Assign separate queries to the two fixtures before
running a series.

### Save and resume section work

Run `node packages/shutong-mcp/scripts/section.ts PAPER SECTION` from the
repository root with the usual corpus configuration. Supply a JSON file as the
third argument to save a revision. For example:

```json
{
  "base_revision": 0,
  "question": "How do the two editions differ here?",
  "claim_ids": [],
  "contrary_claim_ids": [],
  "analysis_ids": [],
  "gaps": ["Locate a corresponding passage in the second edition."]
}
```

Use the returned revision as the next `base_revision`. A read returns the
latest saved record and reruns the audit against current evidence. To save a
scholar-requested draft, supply `draft_requested: true`, `sentences` as
objects with `text` and `claim_ids`, and `review` as a list of findings from
the host's source review. Draft writes require a passing section audit.

## Open a passage on the original source

Run `shutong_search`. When an indexed passage has a unique CiteIndex evidence
entry, the result includes `source_evidence` and its declared root. Load the
trusted root from a previously saved run receipt, then call
`shutong_open_passage` with the result's `source_id`, `node_id`, and that
`trusted_root`. Open the returned local HTML path. The viewer verifies the
source file digest and proof before rendering. A declared search result root
does not independently establish trust.

For PDFs, set `SHUTONG_EVIDENCE_SOURCE_ROOT` to the directory containing the
original PDFs. Set `SHUTONG_EVIDENCE_PYTHON` to a Python interpreter with
PyMuPDF. HTML records use the saved `source.html` in the corpus and can use
the default `python3`. A PDF region encloses the original text block when
coordinates are available. Page-only evidence opens the page without
claiming a precise highlight.
