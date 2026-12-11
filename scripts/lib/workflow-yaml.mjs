// Strict, dependency-free YAML subset parser for GitHub Actions workflows.
//
// Why this exists: the production release gate must reason about the *structure* of
// the workflow (which trigger keys exist, which job condition guards the deploy, which
// environment that job declares) instead of grepping for strings. A grep cannot tell
// `on: workflow_dispatch` from a comment that mentions it, and it cannot tell a job
// condition from a `run:` script that prints the same text.
//
// Design rules:
//  - Supported: block mappings, block sequences, plain/quoted scalars, folded plain
//    scalars, block scalars (`|`, `>`, with `-`/`+` chomping), flow sequences and flow
//    mappings, comments, and the YAML booleans/null literals.
//  - Unsupported: anchors, aliases, tags, multiple documents, tab indentation, complex
//    (`?`) keys, and multi-line quoted scalars. Those raise instead of guessing, so the
//    caller can fail closed. A workflow the parser cannot read is never treated as safe.
//  - Comments are discarded, so documentation that *describes* a forbidden construct can
//    never be mistaken for the construct itself.
//
// This is deliberately not a general YAML implementation. It is the smallest parser that
// reads `.github/workflows/*.yml` faithfully and refuses everything else.

export class WorkflowYamlError extends Error {
  constructor(message, line) {
    super(line ? `${message} (line ${line})` : message);
    this.name = "WorkflowYamlError";
    this.line = line ?? null;
  }
}

const KEY_LIKE_RE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s:#][^:]*?)\s*:(\s|$)/;
const SEQUENCE_RE = /^-(?:\s+(.*))?$/;
const BLOCK_SCALAR_RE = /^([|>])([+-]?)(\d*)$/;

/** Parse workflow YAML. Never throws: returns { value, problems }. */
export function parseWorkflowYaml(text) {
  const problems = [];
  let value = null;
  try {
    value = new Parser(String(text ?? "")).parseDocument();
  } catch (error) {
    problems.push(error instanceof WorkflowYamlError ? error.message : `unreadable YAML: ${error.message}`);
    value = null;
  }
  return { value, problems };
}

/** Parse and return the document, throwing on unsupported input. */
export function loadWorkflowYaml(text) {
  const { value, problems } = parseWorkflowYaml(text);
  if (problems.length > 0) throw new WorkflowYamlError(problems[0]);
  return value;
}

function plainScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "~" || trimmed === "null" || trimmed === "Null" || trimmed === "NULL") {
    return null;
  }
  if (/^(true|True|TRUE)$/.test(trimmed)) return true;
  if (/^(false|False|FALSE)$/.test(trimmed)) return false;
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  if (/^-?\d+\.\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

/** Remove a trailing ` # comment` that is not inside a quoted string. */
function stripComment(text) {
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "#" && (index === 0 || /\s/.test(text[index - 1]))) return text.slice(0, index);
  }
  return text;
}

class Parser {
  constructor(text) {
    this.lines = text.split(/\r?\n/).map((raw, index) => ({ raw, lineNo: index + 1 }));
    this.cursor = 0;
  }

  parseDocument() {
    const first = this.nextSignificant(0);
    if (first === -1) return null;
    const raw = this.lines[first].raw;
    if (/^---\s*$/.test(raw)) {
      throw new WorkflowYamlError("multiple documents / explicit document start are not supported", this.lines[first].lineNo);
    }
    if (this.indentOf(raw, first) !== 0) {
      throw new WorkflowYamlError("document does not start at column 0", this.lines[first].lineNo);
    }
    const value = this.parseBlock(0);
    const rest = this.nextSignificant(this.cursor);
    if (rest !== -1) {
      throw new WorkflowYamlError("unexpected content after the document body", this.lines[rest].lineNo);
    }
    return value;
  }

  nextSignificant(from) {
    for (let index = from; index < this.lines.length; index += 1) {
      const raw = this.lines[index].raw;
      if (raw.trim() === "") continue;
      if (/^\s*#/.test(raw)) continue;
      return index;
    }
    return -1;
  }

  indentOf(raw, index) {
    const match = raw.match(/^[ ]*/);
    const indent = match ? match[0].length : 0;
    if (raw[indent] === "\t") {
      throw new WorkflowYamlError("tab indentation is not supported", this.lines[index]?.lineNo);
    }
    return indent;
  }

  parseBlock(indent) {
    const index = this.nextSignificant(this.cursor);
    if (index === -1) return null;
    const raw = this.lines[index].raw;
    const lineIndent = this.indentOf(raw, index);
    if (lineIndent < indent) return null;
    if (lineIndent > indent) {
      throw new WorkflowYamlError("unexpected indentation", this.lines[index].lineNo);
    }
    const content = raw.slice(lineIndent);
    if (SEQUENCE_RE.test(content)) return this.parseSequence(indent);
    return this.parseMapping(indent);
  }

  parseSequence(indent) {
    const items = [];
    for (;;) {
      const index = this.nextSignificant(this.cursor);
      if (index === -1) break;
      const raw = this.lines[index].raw;
      const lineIndent = this.indentOf(raw, index);
      if (lineIndent < indent) break;
      if (lineIndent > indent) {
        throw new WorkflowYamlError("unexpected indentation inside a sequence", this.lines[index].lineNo);
      }
      const content = raw.slice(lineIndent);
      const match = content.match(SEQUENCE_RE);
      if (!match) break;
      const rest = stripComment(match[1] ?? "").trim();
      const lineNo = this.lines[index].lineNo;
      this.cursor = index + 1;

      if (rest === "") {
        const next = this.nextSignificant(this.cursor);
        if (next !== -1 && this.indentOf(this.lines[next].raw, next) > indent) {
          items.push(this.parseBlock(this.indentOf(this.lines[next].raw, next)));
        } else {
          items.push(null);
        }
        continue;
      }
      if (KEY_LIKE_RE.test(rest)) {
        const offset = content.length - (match[1] ?? "").length;
        items.push(this.parseMapping(indent + offset, { content: rest, lineNo }));
        continue;
      }
      items.push(this.parseScalarValue(rest, indent, lineNo));
    }
    return items;
  }

  parseMapping(indent, seed = null) {
    const map = {};
    let pending = seed;
    for (;;) {
      let content;
      let lineNo;
      if (pending) {
        content = pending.content;
        lineNo = pending.lineNo;
        pending = null;
      } else {
        const index = this.nextSignificant(this.cursor);
        if (index === -1) break;
        const raw = this.lines[index].raw;
        const lineIndent = this.indentOf(raw, index);
        if (lineIndent < indent) break;
        if (lineIndent > indent) {
          throw new WorkflowYamlError("unexpected indentation inside a mapping", this.lines[index].lineNo);
        }
        content = raw.slice(lineIndent);
        if (SEQUENCE_RE.test(content)) break;
        lineNo = this.lines[index].lineNo;
        this.cursor = index + 1;
      }

      const { key, rest } = this.splitKey(content, lineNo);
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        throw new WorkflowYamlError(`duplicate key "${key}"`, lineNo);
      }
      map[key] = this.parseValue(rest, indent, lineNo);
    }
    return map;
  }

  splitKey(content, lineNo) {
    if (content.startsWith("?")) {
      throw new WorkflowYamlError("complex mapping keys are not supported", lineNo);
    }
    if (content.startsWith('"') || content.startsWith("'")) {
      const quoted = this.readQuoted(content, 0, lineNo);
      const after = content.slice(quoted.end);
      const match = after.match(/^\s*:(\s|$)/);
      if (!match) throw new WorkflowYamlError("expected a quoted key followed by ':'", lineNo);
      return { key: quoted.value, rest: stripComment(after.slice(match[0].length)).trim() };
    }
    const colon = content.indexOf(":");
    if (colon === -1) throw new WorkflowYamlError("expected 'key: value'", lineNo);
    const afterColon = content[colon + 1];
    if (afterColon !== undefined && afterColon !== " " && afterColon !== "\t") {
      throw new WorkflowYamlError("expected a space after ':'", lineNo);
    }
    const key = content.slice(0, colon).trim();
    if (key === "") throw new WorkflowYamlError("empty mapping key", lineNo);
    const rest = stripComment(content.slice(colon + 1)).trim();
    return { key, rest };
  }

  parseValue(rest, indent, lineNo) {
    if (rest === "") {
      const next = this.nextSignificant(this.cursor);
      if (next === -1) return null;
      const nextIndent = this.indentOf(this.lines[next].raw, next);
      if (nextIndent > indent) return this.parseBlock(nextIndent);
      if (nextIndent === indent && SEQUENCE_RE.test(this.lines[next].raw.slice(nextIndent))) {
        return this.parseSequence(indent);
      }
      return null;
    }
    const block = rest.match(BLOCK_SCALAR_RE);
    if (block) return this.parseBlockScalar(block, indent);
    return this.parseScalarValue(rest, indent, lineNo);
  }

  parseBlockScalar(match, indent) {
    const [, style, chomp] = match;
    const collected = [];
    let contentIndent = null;
    for (;;) {
      const line = this.lines[this.cursor];
      if (!line) break;
      const raw = line.raw;
      if (raw.trim() === "") {
        collected.push("");
        this.cursor += 1;
        continue;
      }
      const lineIndent = this.indentOf(raw, this.cursor);
      if (lineIndent <= indent) break;
      if (contentIndent === null) contentIndent = lineIndent;
      if (lineIndent < contentIndent) {
        throw new WorkflowYamlError("block scalar line is less indented than its first line", line.lineNo);
      }
      collected.push(raw.slice(contentIndent));
      this.cursor += 1;
    }
    // Drop the trailing blank lines the loop may have collected past the block.
    while (collected.length > 0 && collected[collected.length - 1] === "") collected.pop();
    const body = style === "|" ? collected.join("\n") : collected.join("\n").replace(/([^\n])\n(?=[^\n])/g, "$1 ");
    if (chomp === "-") return body;
    return collected.length === 0 ? "" : `${body}\n`;
  }

  parseScalarValue(rest, indent, lineNo) {
    if (rest.startsWith("[")) return this.parseFlowSequence(rest, lineNo);
    if (rest.startsWith("{")) return this.parseFlowMapping(rest, lineNo);
    if (rest.startsWith('"') || rest.startsWith("'")) {
      const quoted = this.readQuoted(rest, 0, lineNo);
      const trailing = rest.slice(quoted.end).trim();
      if (trailing !== "") {
        throw new WorkflowYamlError("unexpected text after a quoted scalar", lineNo);
      }
      return quoted.value;
    }
    if (/^[&*!]/.test(rest)) {
      throw new WorkflowYamlError("anchors, aliases and tags are not supported", lineNo);
    }
    let value = rest;
    // A plain scalar may continue on more-indented lines; fold with a space.
    for (;;) {
      const next = this.nextSignificant(this.cursor);
      if (next === -1) break;
      const nextIndent = this.indentOf(this.lines[next].raw, next);
      if (nextIndent <= indent) break;
      const content = stripComment(this.lines[next].raw.slice(nextIndent)).trim();
      if (KEY_LIKE_RE.test(content) || SEQUENCE_RE.test(content)) {
        throw new WorkflowYamlError("nested structure under a scalar value", this.lines[next].lineNo);
      }
      value = `${value} ${content}`;
      this.cursor = next + 1;
    }
    return plainScalar(value);
  }

  readQuoted(text, start, lineNo) {
    const quote = text[start];
    let value = "";
    for (let index = start + 1; index < text.length; index += 1) {
      const char = text[index];
      if (quote === "'") {
        if (char === "'") {
          if (text[index + 1] === "'") {
            value += "'";
            index += 1;
            continue;
          }
          return { value, end: index + 1 };
        }
        value += char;
        continue;
      }
      if (char === "\\") {
        const escape = text[index + 1];
        const map = { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\", "/": "/", "0": "\0" };
        if (!(escape in map)) throw new WorkflowYamlError(`unsupported escape \\${escape}`, lineNo);
        value += map[escape];
        index += 1;
        continue;
      }
      if (char === '"') return { value, end: index + 1 };
      value += char;
    }
    throw new WorkflowYamlError("unterminated quoted scalar (multi-line strings are not supported)", lineNo);
  }

  parseFlowSequence(text, lineNo) {
    if (!text.trimEnd().endsWith("]")) {
      throw new WorkflowYamlError("unterminated flow sequence", lineNo);
    }
    const items = this.splitFlow(text.trimEnd().slice(1, -1), lineNo);
    return items.map((item) => {
      const trimmed = item.trim();
      if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        throw new WorkflowYamlError("nested flow collections are not supported", lineNo);
      }
      if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
        return this.readQuoted(trimmed, 0, lineNo).value;
      }
      return plainScalar(trimmed);
    });
  }

  parseFlowMapping(text, lineNo) {
    if (!text.trimEnd().endsWith("}")) {
      throw new WorkflowYamlError("unterminated flow mapping", lineNo);
    }
    const entries = this.splitFlow(text.trimEnd().slice(1, -1), lineNo);
    const map = {};
    for (const entry of entries) {
      const trimmed = entry.trim();
      if (trimmed === "") continue;
      const colon = trimmed.indexOf(":");
      if (colon === -1) throw new WorkflowYamlError("flow mapping entry without ':'", lineNo);
      const key = trimmed.slice(0, colon).trim();
      const rawValue = trimmed.slice(colon + 1).trim();
      map[key] = rawValue.startsWith('"') || rawValue.startsWith("'")
        ? this.readQuoted(rawValue, 0, lineNo).value
        : plainScalar(rawValue);
    }
    return map;
  }

  splitFlow(body, lineNo) {
    const parts = [];
    let current = "";
    let quote = null;
    let depth = 0;
    for (let index = 0; index < body.length; index += 1) {
      const char = body[index];
      if (quote) {
        current += char;
        if (char === "\\" && quote === '"') {
          current += body[index + 1] ?? "";
          index += 1;
        } else if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        current += char;
        continue;
      }
      if (char === "[" || char === "{") depth += 1;
      if (char === "]" || char === "}") depth -= 1;
      if (char === "," && depth === 0) {
        parts.push(current);
        current = "";
        continue;
      }
      current += char;
    }
    if (current.trim() !== "") parts.push(current);
    return parts;
  }
}

export default parseWorkflowYaml;
