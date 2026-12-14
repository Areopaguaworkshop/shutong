import { safeDump } from "../contract/pyyaml.ts";

/**
 * Serialize note frontmatter with PyYAML-compatible bytes so note_digest stays
 * compatible with notes written by PyYAML (`yaml.safe_dump` with
 * allow_unicode=True, sort_keys=False, default_flow_style=False).
 */
export function serializeNote(metadata: Record<string, unknown>, body: string): string {
  return `---\n${safeDump(metadata)}---\n${body}`;
}
