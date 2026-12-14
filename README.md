# Shutong 書童

**An academic-research application for coding agents — backend-as-agent via MCP**

<p align="center">
  <img src="https://img.shields.io/badge/node-%E2%89%A524-brightgreen.svg" alt="Node.js 24+">
  <img src="https://img.shields.io/badge/python-3.12+-blue.svg" alt="Python 3.12+">
  <img src="https://img.shields.io/npm/dt/@ephremyuan/shutong" alt="npm total downloads">
  <img src="https://img.shields.io/badge/license-MIT-green.svg" alt="License: MIT">
</p>

---

## What Shutong does

Shutong helps a host agent discover scholarly sources, ingest approved material,
and retrieve passages with edition-specific Chicago author-date citations.
The host uses those passages to answer questions and can export a requested draft
to DOCX. Workspace scope, corpus integrity checks, and session state live locally.

## Architecture

![Shutong architecture: host agent, TypeScript MCP server, SQLite FTS5 index, CiteIndex CLI, local corpus, paper workspace and optional retrieval worker](docs/images/shutong-architecture.png)

The host agent follows the project skills and calls the TypeScript MCP server
over stdio. The server queries public bibliography providers, retrieves and
verifies local passages, writes notes and claims with PyYAML-compatible
frontmatter, and manages paper state and draft export. SQLite FTS5 provides
local passage retrieval. CiteIndex handles source intake, and the optional
`retrieve.py` worker adds Passim and BGE-M3 ranking.

### Host adapters

| Host | MCP registration | Agent definitions | Skills | Session instructions |
|------|------------------|--------|--------|-------------------------|
| **OpenCode** | `opencode.json` `mcp.servers.shutong` | none | `.agents/skills/*/SKILL.md` | `AGENTS.md` |
| **Claude Code** | `.mcp.json` | none | `.claude/skills/*/SKILL.md` | `CLAUDE.md` |
| **Codex** | `.codex/config.toml` `[mcp_servers.shutong]` | none | `.codex/skills/*/SKILL.md` | `AGENTS.md` |
| **Pi** | `.pi/mcp.json` `mcpServers.shutong` | none | `.pi/skills/*/SKILL.md` | host instructions |
| **DeepSeek Harness** | `adapters/deepseek-harness/shutong.ts` (MCP stdio) | none | plugin `ctx.systemPrompt` | plugin `agent.inject()` |

Shutong ships no agent definitions. A host keeps its own agent runtime; Shutong
supplies the MCP server, the skill pack, and the routing rules in `AGENTS.md`.

See `adapters/README.md` for details. OMP (oh-my-pi) can connect through its
documented `mcpServers` config; use the host's own config rather than a Shutong
agent definition. Hermes receives a manual MCP configuration note.

---

## Quick Start

### Install the TypeScript MCP server

Use Node.js 24 or newer. For a checkout with the latest local changes:

```bash
cd packages/shutong-mcp
npm ci
npm run build
npm link
```

Use `shutong-mcp doctor` to check the local setup. Source intake uses the
`citeindex` CLI. Notes are written entirely in TypeScript with PyYAML-compatible
bytes, so existing note digests stay identical. Passim and BGE-M3 are optional
retrieval methods with separate local dependencies.

### Use it inside a host

You don't run Shutong as a standalone app — you connect it to an agent host and ask in natural language.

**OpenCode** (already wired):
```bash
opencode
```

**Claude Code**:
```bash
claude
```

**Codex**:
```bash
codex
```

**DeepSeek Harness** — load `adapters/deepseek-harness/shutong.ts` (MCP stdio) as a plugin (dev-preview; verify against installed Cordis version).

Shutong auto-loads the project instructions, calls `shutong_state_wake_up` at
session start, confirms the active work, and routes only necessary tasks to
Workspace Planner, Bibliographer, Ingestor, and Verifier.

### The workflow, step by step

![Shutong workflow from a section question through evidence audit and draft review](docs/images/shutong-workflow.png)

1. Confirm the work and choose the source scope.
2. Use `explore-bibliography` to discover sources as needed. Approve access, ingest them, and refresh the index.
3. Use `cite-research` and `shutong_search` in passage mode to retrieve cited text for a question,
   quotation or parallel passage.
4. If requested, draft from the cited passages and export the supplied Markdown
   with `shutong_paper_export_docx`.

See the [passage-search setup](packages/shutong-mcp/README.md#passage-search)
for Passim, BGE-M3 and scoped requests.

### Paper-scoped research

Create a paper workspace, add only the sources it may use, and activate it:

```bash
bun run shutong -- paper create nicea --title "Nicaea" --question "How did doctrine develop?"
bun run shutong -- paper add-source nicea athanasius-de-incarnation --role primary
bun run shutong -- paper use nicea
bun run shutong -- paper audit
```

An active paper scopes searches to its source set. To retrieve cited passages
through the MCP server, call `shutong_search` with:

```json
{"mode":"passages","intent":"topic","query":"How do these authors describe hospitality?","top_k":10}
```

Use `intent: "quotation"` with wording to locate or `intent: "parallel"` with
wording or a seed passage ID. The result includes original text, a locator, a
citation, and match details. A discovered bibliography record becomes searchable
after ingestion and indexing. For a running TypeScript MCP server, restart the
server after ingestion so the default index rebuild sees the new source.

---

## CLI Commands

### Bun launcher (project scaffolding)

```bash
bun run shutong -- init         # create native .shutong project scaffolding
bun run shutong -- paper        # create, activate, audit, or assign sources to a paper
bun run shutong -- doctor       # diagnose project and MCP health
bun run shutong -- status       # show engine status
```

---

## MCP Tools

| Category | Tool | Description |
|----------|------|-------------|
| **State** | `shutong_state_wake_up` | cross-session context (passport + diary + graph) for session start |
| **State** | `shutong_state_snapshot` | unified snapshot of all research state |
| **State** | `shutong_state_record_session` | record a session across diary + passport |
| **Status** | `shutong_status` | corpus health + integrity + research state in one call |
| Research | `shutong_search` | keyword, regex, or ranked cited passages (`mode`) |
| Research | `shutong_verify` | node or whole-corpus Merkle verification (`mode`) |
| Bibliography | `shutong_bibliography_search` | public scholarly metadata search |
| Bibliography | `shutong_bibliography_source_catalog` | available source adapters and access classes |
| Bibliography | `shutong_bibliography`, `shutong_source` | bibliography record and source writes |
| Analysis | `shutong_analysis` | concordance, collocations, quotation, text reuse, contextual sentiment |
| Ingest | `shutong_ingest` | ingest PDF/URL/DJVU/media into corpus |
| Ingest | `shutong_ingest_status` | check ingestion progress |
| Ingest | `shutong_delete_document` | remove document from corpus |
| Paper | `shutong_paper_use`, `shutong_paper_status`, `shutong_paper_audit`, `shutong_paper_export_docx` | activation, gates, status, and export |
| Workspace | `shutong_workspace` | `create_paper`, `create_project`, `create_work`, `list`, `plan_switch`, `activate` |
| Corpus | `shutong_corpus`, `shutong_citation` | corpus state and citation operations |
| Memory | `shutong_memory` | search, list, and save research memory |
| Outreach | `shutong_outreach` | record public contact or draft unsent outreach |
| Evidence | `shutong_note`, `shutong_claim` | maintain source-linked notes and verified claims |
| Verification | `shutong_verifier_report` | record or scholar-override evidence reports |

---

## Project Layout

```
shutong/
├── AGENTS.md                    # Scholar Principle + research protocols (OpenCode/Codex)
├── CLAUDE.md                    # same, for Claude Code
├── opencode.json                # OpenCode MCP config
├── .mcp.json                    # Claude Code MCP config
├── .claude/                     # Claude Code commands + skills
├── .codex/                      # Codex config + skills
├── .opencode/                   # OpenCode commands
├── .shutong/                    # local paper data, glossary, and compatibility artifacts
├── adapters/                    # DeepSeek Harness plugin + adapter README
├── packages/shutong-mcp/        # TypeScript MCP server, FTS5 search, optional retrieve.py
├── shutong/                     # Bun launcher (scaffolding CLI)
├── scripts/                     # standalone ingest/export helpers
├── corpus/                      # digitalized, indexed source derivatives
├── library/                     # preserved original source files
└── papers/                      # paper manifests, drafts, and notes
```

---

## Design rules

- **Separate discovery and corpus search.** Bibliography discovery returns
  candidate metadata. CiteIndex intake creates the artifacts used for retrieval.
- **Inspect the original text.** Use passage locators and Merkle integrity
  checks before quoting. Cite the source edition used by the passage.
- **Keep advanced retrieval optional.** Passim and BGE-M3 require local setup.
  Search reports unavailable methods and can return exact or BM25 results.
- **Cite from retrieval.** The public workflow uses located corpus passages.
  Existing notes and claims remain available on disk.

## Development

```bash
bun run typecheck
(cd shutong && bun test ./test)
(cd packages/shutong-mcp && npm ci && npm run build && npm test)
```

## License

MIT License
