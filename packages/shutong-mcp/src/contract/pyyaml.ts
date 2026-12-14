/**
 * Emission-compatible subset of PyYAML `yaml.safe_dump(data, allow_unicode=True,
 * sort_keys=False, default_flow_style=False)`.
 *
 * The note frontmatter digest is the SHA-256 of the whole note file, so the
 * bytes must match what PyYAML writes. This is a port of the PyYAML 6 Emitter
 * scalar analyser/writers and block-collection layout for the shapes note
 * metadata uses: mappings, sequences and string/bool/null/number scalars.
 *
 * Floats are best-effort (JavaScript and Python format some exponents
 * differently); note metadata does not use floats.
 */

const BEST_INDENT = 2;
const BEST_WIDTH = 80;

const LINE_BREAKS = new Set([0x0a, 0x85, 0x2028, 0x2029]);

const ESCAPE_REPLACEMENTS = new Map<number, string>([
  [0x00, "0"],
  [0x07, "a"],
  [0x08, "b"],
  [0x09, "t"],
  [0x0a, "n"],
  [0x0b, "v"],
  [0x0c, "f"],
  [0x0d, "r"],
  [0x1b, "e"],
  [0x22, '"'],
  [0x5c, "\\"],
  [0x85, "N"],
  [0xa0, "_"],
  [0x2028, "L"],
  [0x2029, "P"],
]);

interface ScalarAnalysis {
  scalar: string;
  empty: boolean;
  multiline: boolean;
  allowFlowPlain: boolean;
  allowBlockPlain: boolean;
  allowSingleQuoted: boolean;
  allowDoubleQuoted: boolean;
  allowBlock: boolean;
}

function toCodePoints(text: string): number[] {
  return Array.from(text, (ch) => ch.codePointAt(0)!);
}

function sliceCodePoints(cps: number[], start: number, end: number): string {
  let out = "";
  for (let index = start; index < end; index += 1) out += String.fromCodePoint(cps[index]);
  return out;
}

function isBreak(ch: number | null): boolean {
  return ch !== null && LINE_BREAKS.has(ch);
}

function isWhitespace(ch: number): boolean {
  return ch === 0x00 || ch === 0x20 || ch === 0x09 || ch === 0x0d || LINE_BREAKS.has(ch);
}

const IMPLICIT_RESOLVERS: RegExp[] = [
  /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/,
  /^(?:[-+]?(?:[0-9][0-9_]*)\.[0-9_]*(?:[eE][-+][0-9]+)?|\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/,
  /^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x[0-9a-fA-F_]+|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)$/,
  /^(?:<<)$/,
  /^(?:~|null|Null|NULL|)$/,
  /^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[Tt]|[ \t]+)[0-9]{1,2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]*)?(?:[ \t]*(?:Z|[-+][0-9]{1,2}(?::[0-9]{2})?))?)$/,
  /^(?:=)$/,
  /^(?:!|&|\*)$/,
];

/** True when PyYAML's implicit resolver reads this plain string as a non-str tag. */
function resolvesAsPlainString(text: string): boolean {
  for (const pattern of IMPLICIT_RESOLVERS) {
    if (pattern.test(text)) return false;
  }
  return true;
}

class Emitter {
  private readonly out: string[] = [];
  private column = 0;
  private whitespace = true;
  private indention = true;
  private indent: number | null = null;
  private readonly indents: Array<number | null> = [];
  private flowLevel = 0;
  private rootContext = false;
  private sequenceContext = false;
  private mappingContext = false;
  private simpleKeyContext = false;

  toString(): string {
    return this.out.join("");
  }

  private increaseIndent(flow: boolean, indentless = false): void {
    this.indents.push(this.indent);
    if (this.indent === null) {
      this.indent = flow ? BEST_INDENT : 0;
    } else if (!indentless) {
      this.indent += BEST_INDENT;
    }
  }

  private writeIndicator(indicator: string, needWhitespace: boolean, whitespace = false, indention = false): void {
    const data = this.whitespace || !needWhitespace ? indicator : ` ${indicator}`;
    this.whitespace = whitespace;
    this.indention = this.indention && indention;
    this.column += data.length;
    this.out.push(data);
  }

  private writeIndent(): void {
    const indent = this.indent ?? 0;
    if (
      !this.indention ||
      this.column > indent ||
      (this.column === indent && !this.whitespace)
    ) {
      this.writeLineBreak();
    }
    if (this.column < indent) {
      this.whitespace = true;
      const data = " ".repeat(indent - this.column);
      this.column = indent;
      this.out.push(data);
    }
  }

  private writeLineBreak(data = "\n"): void {
    this.whitespace = true;
    this.indention = true;
    this.column = 0;
    this.out.push(data);
  }

  // Scalar analysis and emission.

  private analyzeScalar(scalar: string): ScalarAnalysis {
    if (!scalar) {
      return {
        scalar,
        empty: true,
        multiline: false,
        allowFlowPlain: false,
        allowBlockPlain: true,
        allowSingleQuoted: true,
        allowDoubleQuoted: true,
        allowBlock: false,
      };
    }

    const cps = toCodePoints(scalar);
    const len = cps.length;
    let blockIndicators = false;
    let flowIndicators = false;
    let lineBreaks = false;
    let specialCharacters = false;
    let leadingSpace = false;
    let leadingBreak = false;
    let trailingSpace = false;
    let trailingBreak = false;
    let breakSpace = false;
    let spaceBreak = false;

    if (scalar.startsWith("---") || scalar.startsWith("...")) {
      blockIndicators = true;
      flowIndicators = true;
    }

    let precededByWhitespace = true;
    let followedByWhitespace = len === 1 || isWhitespace(cps[1]);
    let previousSpace = false;
    let previousBreak = false;

    for (let index = 0; index < len; index += 1) {
      const ch = cps[index];
      const char = String.fromCodePoint(ch);

      if (index === 0) {
        if ("#,[]{}&*!|>'\"%@`".includes(char)) {
          flowIndicators = true;
          blockIndicators = true;
        }
        if (char === "?" || char === ":") {
          flowIndicators = true;
          if (followedByWhitespace) blockIndicators = true;
        }
        if (char === "-" && followedByWhitespace) {
          flowIndicators = true;
          blockIndicators = true;
        }
      } else {
        if (",?[]{}".includes(char)) flowIndicators = true;
        if (char === ":") {
          flowIndicators = true;
          if (followedByWhitespace) blockIndicators = true;
        }
        if (char === "#" && precededByWhitespace) {
          flowIndicators = true;
          blockIndicators = true;
        }
      }

      if (LINE_BREAKS.has(ch)) lineBreaks = true;
      if (!(ch === 0x0a || (ch >= 0x20 && ch <= 0x7e))) {
        const unicodeChar =
          ch === 0x85 ||
          (ch >= 0xa0 && ch <= 0xd7ff) ||
          (ch >= 0xe000 && ch <= 0xfffd) ||
          (ch >= 0x10000 && ch < 0x10ffff);
        if (!(unicodeChar && ch !== 0xfeff)) specialCharacters = true;
      }

      if (ch === 0x20) {
        if (index === 0) leadingSpace = true;
        if (index === len - 1) trailingSpace = true;
        if (previousBreak) breakSpace = true;
        previousSpace = true;
        previousBreak = false;
      } else if (LINE_BREAKS.has(ch)) {
        if (index === 0) leadingBreak = true;
        if (index === len - 1) trailingBreak = true;
        if (previousSpace) spaceBreak = true;
        previousSpace = false;
        previousBreak = true;
      } else {
        previousSpace = false;
        previousBreak = false;
      }

      precededByWhitespace = isWhitespace(ch);
      const nextIndex = index + 1;
      followedByWhitespace = nextIndex + 1 >= len || isWhitespace(cps[nextIndex + 1]);
    }

    let allowFlowPlain = true;
    let allowBlockPlain = true;
    let allowSingleQuoted = true;
    const allowDoubleQuoted = true;
    let allowBlock = true;

    if (leadingSpace || leadingBreak || trailingSpace || trailingBreak) {
      allowFlowPlain = false;
      allowBlockPlain = false;
    }
    if (trailingSpace) allowBlock = false;
    if (breakSpace) {
      allowFlowPlain = false;
      allowBlockPlain = false;
      allowSingleQuoted = false;
    }
    if (spaceBreak || specialCharacters) {
      allowFlowPlain = false;
      allowBlockPlain = false;
      allowSingleQuoted = false;
      allowBlock = false;
    }
    if (lineBreaks) {
      allowFlowPlain = false;
      allowBlockPlain = false;
    }
    if (flowIndicators) allowFlowPlain = false;
    if (blockIndicators) allowBlockPlain = false;

    return {
      scalar,
      empty: false,
      multiline: lineBreaks,
      allowFlowPlain,
      allowBlockPlain,
      allowSingleQuoted,
      allowDoubleQuoted,
      allowBlock,
    };
  }

  private chooseScalarStyle(analysis: ScalarAnalysis, implicitPlain: boolean): "" | "'" | '"' {
    if (
      implicitPlain &&
      !(this.simpleKeyContext && (analysis.empty || analysis.multiline)) &&
      (this.flowLevel ? analysis.allowFlowPlain : analysis.allowBlockPlain)
    ) {
      return "";
    }
    if (analysis.allowSingleQuoted && !(this.simpleKeyContext && analysis.multiline)) {
      return "'";
    }
    return '"';
  }

  private processScalar(value: unknown): void {
    let text: string;
    let implicitPlain: boolean;
    if (typeof value === "string") {
      text = value;
      implicitPlain = resolvesAsPlainString(text);
    } else if (typeof value === "boolean") {
      text = value ? "true" : "false";
      implicitPlain = true;
    } else if (value === null || value === undefined) {
      text = "null";
      implicitPlain = true;
    } else if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw new Error("note frontmatter cannot serialize non-finite numbers");
      }
      text = String(value);
      implicitPlain = true;
    } else {
      throw new Error(`note frontmatter cannot serialize ${typeof value}`);
    }
    const analysis = this.analyzeScalar(text);
    const style = this.chooseScalarStyle(analysis, implicitPlain);
    const split = !this.simpleKeyContext;
    if (style === '"') this.writeDoubleQuoted(text, split);
    else if (style === "'") this.writeSingleQuoted(text, split);
    else this.writePlain(text, split);
  }

  private writePlain(text: string, split: boolean): void {
    if (!text) return;
    if (!this.whitespace) {
      this.column += 1;
      this.out.push(" ");
    }
    this.whitespace = false;
    this.indention = false;
    const cps = toCodePoints(text);
    const len = cps.length;
    let spaces = false;
    let breaks = false;
    let start = 0;
    let end = 0;
    while (end <= len) {
      const ch = end < len ? cps[end] : null;
      if (spaces) {
        if (ch !== 0x20) {
          if (start + 1 === end && this.column > BEST_WIDTH && split) {
            this.writeIndent();
            this.whitespace = false;
            this.indention = false;
          } else {
            const data = sliceCodePoints(cps, start, end);
            this.column += end - start;
            this.out.push(data);
          }
          start = end;
        }
      } else if (breaks) {
        if (!isBreak(ch)) {
          if (cps[start] === 0x0a) this.writeLineBreak();
          for (let index = start; index < end; index += 1) {
            const br = cps[index];
            this.writeLineBreak(br === 0x0a ? "\n" : String.fromCodePoint(br));
          }
          this.writeIndent();
          this.whitespace = false;
          this.indention = false;
          start = end;
        }
      } else if (ch === null || ch === 0x20 || isBreak(ch)) {
        const data = sliceCodePoints(cps, start, end);
        this.column += end - start;
        this.out.push(data);
        start = end;
      }
      if (ch !== null) {
        spaces = ch === 0x20;
        breaks = isBreak(ch);
      }
      end += 1;
    }
  }

  private writeSingleQuoted(text: string, split: boolean): void {
    this.writeIndicator("'", true);
    const cps = toCodePoints(text);
    const len = cps.length;
    let spaces = false;
    let breaks = false;
    let start = 0;
    let end = 0;
    while (end <= len) {
      const ch = end < len ? cps[end] : null;
      if (spaces) {
        if (ch === null || ch !== 0x20) {
          if (
            start + 1 === end &&
            this.column > BEST_WIDTH &&
            split &&
            start !== 0 &&
            end !== len
          ) {
            this.writeIndent();
          } else {
            const data = sliceCodePoints(cps, start, end);
            this.column += end - start;
            this.out.push(data);
          }
          start = end;
        }
      } else if (breaks) {
        if (ch === null || !isBreak(ch)) {
          if (cps[start] === 0x0a) this.writeLineBreak();
          for (let index = start; index < end; index += 1) {
            const br = cps[index];
            this.writeLineBreak(br === 0x0a ? "\n" : String.fromCodePoint(br));
          }
          this.writeIndent();
          start = end;
        }
      } else if (ch === null || ch === 0x20 || isBreak(ch) || ch === 0x27) {
        if (start < end) {
          const data = sliceCodePoints(cps, start, end);
          this.column += end - start;
          this.out.push(data);
          start = end;
        }
      }
      if (ch === 0x27) {
        this.out.push("''");
        this.column += 2;
        start = end + 1;
      }
      if (ch !== null) {
        spaces = ch === 0x20;
        breaks = isBreak(ch);
      }
      end += 1;
    }
    this.writeIndicator("'", false);
  }

  private writeDoubleQuoted(text: string, split: boolean): void {
    this.writeIndicator('"', true);
    const cps = toCodePoints(text);
    const len = cps.length;
    let start = 0;
    let end = 0;
    while (end <= len) {
      const ch = end < len ? cps[end] : null;
      const printable =
        ch !== null &&
        ((ch >= 0x20 && ch <= 0x7e) || (ch >= 0xa0 && ch <= 0xd7ff) || (ch >= 0xe000 && ch <= 0xfffd));
      if (
        ch === null ||
        ch === 0x22 ||
        ch === 0x5c ||
        ch === 0x85 ||
        ch === 0x2028 ||
        ch === 0x2029 ||
        ch === 0xfeff ||
        !printable
      ) {
        if (start < end) {
          const data = sliceCodePoints(cps, start, end);
          this.column += end - start;
          this.out.push(data);
          start = end;
        }
        if (ch !== null) {
          const replacement = ESCAPE_REPLACEMENTS.get(ch);
          let data: string;
          if (replacement !== undefined) data = `\\${replacement}`;
          else if (ch <= 0xff) data = `\\x${ch.toString(16).toUpperCase().padStart(2, "0")}`;
          else if (ch <= 0xffff) data = `\\u${ch.toString(16).toUpperCase().padStart(4, "0")}`;
          else data = `\\U${ch.toString(16).toUpperCase().padStart(8, "0")}`;
          this.column += data.length;
          this.out.push(data);
          start = end + 1;
        }
      }
      if (
        end > 0 &&
        end < len - 1 &&
        (ch === 0x20 || start >= end) &&
        this.column + (end - start) > BEST_WIDTH &&
        split
      ) {
        const data = `${sliceCodePoints(cps, start, end)}\\`;
        if (start < end) start = end;
        this.column += data.length;
        this.out.push(data);
        this.writeIndent();
        this.whitespace = false;
        this.indention = false;
        if (cps[start] === 0x20) {
          this.out.push("\\");
          this.column += 1;
        }
      }
      end += 1;
    }
    this.writeIndicator('"', false);
  }

  // Node layout.

  private expectScalar(value: unknown): void {
    this.increaseIndent(true);
    this.processScalar(value);
    this.indent = this.indents.pop()!;
  }

  private expectEmptyFlowSequence(): void {
    this.writeIndicator("[", true, true);
    this.flowLevel += 1;
    this.increaseIndent(true);
    this.indent = this.indents.pop()!;
    this.flowLevel -= 1;
    this.writeIndicator("]", false);
  }

  private expectEmptyFlowMapping(): void {
    this.writeIndicator("{", true, true);
    this.flowLevel += 1;
    this.increaseIndent(true);
    this.indent = this.indents.pop()!;
    this.flowLevel -= 1;
    this.writeIndicator("}", false);
  }

  private expectBlockSequence(items: unknown[]): void {
    const indentless = this.mappingContext && !this.indention;
    this.increaseIndent(false, indentless);
    for (const item of items) {
      this.writeIndent();
      this.writeIndicator("-", true, false, true);
      this.expectNode(item, false, true, false, false);
    }
    this.indent = this.indents.pop()!;
  }

  private expectBlockMapping(value: Record<string, unknown>): void {
    this.increaseIndent(false);
    for (const [key, item] of Object.entries(value)) {
      this.writeIndent();
      const analysis = this.analyzeScalar(key);
      // PyYAML counts the prepared `!!str` tag (5 chars) toward the 128 limit.
      const simple =
        toCodePoints(key).length + 5 < 128 && !analysis.empty && !analysis.multiline;
      if (simple) {
        this.expectNode(key, false, false, true, true);
        this.writeIndicator(":", false);
        this.expectNode(item, false, false, true, false);
      } else {
        this.writeIndicator("?", true, false, true);
        this.expectNode(key, false, false, true, false);
        this.writeIndent();
        this.writeIndicator(":", true, false, true);
        this.expectNode(item, false, false, true, false);
      }
    }
    this.indent = this.indents.pop()!;
  }

  private expectNode(
    value: unknown,
    root: boolean,
    sequence: boolean,
    mapping: boolean,
    simpleKey: boolean,
  ): void {
    this.rootContext = root;
    this.sequenceContext = sequence;
    this.mappingContext = mapping;
    this.simpleKeyContext = simpleKey;
    if (value === null || value === undefined || typeof value !== "object") {
      this.expectScalar(value);
    } else if (Array.isArray(value)) {
      if (this.flowLevel || value.length === 0) this.expectEmptyFlowSequence();
      else this.expectBlockSequence(value);
    } else {
      if (this.flowLevel || Object.keys(value).length === 0) this.expectEmptyFlowMapping();
      else this.expectBlockMapping(value as Record<string, unknown>);
    }
  }

  emitDocument(value: unknown): string {
    this.expectNode(value, true, false, false, false);
    this.writeLineBreak();
    return this.toString();
  }
}

export function safeDump(value: unknown): string {
  return new Emitter().emitDocument(value);
}
