---
name: cite-research
description: Retrieve paper-scoped passages for a question, quotation, or textual parallel and verify them before citing.
---

1. Confirm the active paper or pass its `paper_id`. Narrow with `source_ids` when the question names specific sources. Use `library_wide: true` only when the scholar requests a library-wide search.
2. Call `shutong_search` with `mode: passages` and the matching intent.
   - `topic` takes a research question or search terms.
   - `quotation` takes remembered wording. Compare the verbatim text and locator before quoting.
   - `parallel` takes wording or a seed with `source_id` and `node_id`. Inspect both locations before describing the relationship.
3. Read each candidate with its surrounding context and check that it supports the specific claim. Note retrieval warnings or coverage gaps that affect the answer.
4. Call `shutong_verify` with `mode: node`, the result’s `source_id` as `csl_id`, and its SHA-256 as `node_hash`. Treat a failed check as [UNVERIFIED] and exclude the passage from the answer.
5. Cite verified passages in Chicago author-date style with their edition-specific locators. If the evidence falls short, state what the retrieved material supports and identify the gap.
