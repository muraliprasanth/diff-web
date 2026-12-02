// Canonical JSON: parse, sort object keys recursively, pretty-print with 2 spaces.
// Own parser (not JSON.parse) so that:
//   - number literals are kept exactly as written (no float rounding of big ints),
//   - errors carry an exact line and column,
//   - duplicate keys are all kept (stable order) instead of silently dropping one.

export class JsonSyntaxError extends Error {
  readonly line: number;
  readonly column: number;
  readonly offset: number;

  constructor(message: string, line: number, column: number, offset: number) {
    super(`${message} at line ${line}, column ${column}`);
    this.name = 'JsonSyntaxError';
    this.line = line;
    this.column = column;
    this.offset = offset;
  }
}

export type JsonNode =
  | { obj: Array<[string, JsonNode]> }
  | { arr: JsonNode[] }
  | { str: string }
  | { num: string }
  | { lit: 'true' | 'false' | 'null' };

const MAX_DEPTH = 5000;

export function parseJson(text: string): JsonNode {
  let i = 0;
  const n = text.length;
  // Allow a UTF-8 BOM at the start.
  if (text.charCodeAt(0) === 0xfeff) i = 1;

  function fail(msg: string, at = i): never {
    let line = 1;
    let lineStart = 0;
    for (let k = 0; k < at && k < n; k++) {
      if (text.charCodeAt(k) === 10) {
        line++;
        lineStart = k + 1;
      }
    }
    throw new JsonSyntaxError(msg, line, at - lineStart + 1, at);
  }

  function ws(): void {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
  }

  function describe(at: number): string {
    if (at >= n) return 'end of input';
    return JSON.stringify(text[at]);
  }

  function isDigit(ch: string | undefined): boolean {
    return ch !== undefined && ch >= '0' && ch <= '9';
  }

  function str(): string {
    // text[i] === '"'
    const start = i;
    i++;
    let simple = true;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 34) {
        // closing quote
        const raw = text.slice(start, i + 1);
        i++;
        return simple ? raw.slice(1, -1) : (JSON.parse(raw) as string);
      }
      if (c === 92) {
        // backslash
        simple = false;
        const e = text[i + 1];
        if (e === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) fail('Invalid \\u escape in string', i);
          i += 6;
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) {
          i += 2;
        } else {
          fail('Invalid escape in string', i);
        }
        continue;
      }
      if (c < 32) fail('Unescaped control character in string', i);
      i++;
    }
    return fail('Unterminated string', start);
  }

  function num(): JsonNode {
    const start = i;
    if (text[i] === '-') i++;
    if (text[i] === '0') {
      i++;
    } else if (text[i] !== undefined && text[i]! >= '1' && text[i]! <= '9') {
      while (isDigit(text[i])) i++;
    } else {
      fail(`Unexpected ${describe(i)}`, i);
    }
    if (text[i] === '.') {
      i++;
      if (!isDigit(text[i])) fail('Expected digit after decimal point', i);
      while (isDigit(text[i])) i++;
    }
    if (text[i] === 'e' || text[i] === 'E') {
      i++;
      if (text[i] === '+' || text[i] === '-') i++;
      if (!isDigit(text[i])) fail('Expected digit in exponent', i);
      while (isDigit(text[i])) i++;
    }
    return { num: text.slice(start, i) };
  }

  function word(w: 'true' | 'false' | 'null'): JsonNode {
    if (text.startsWith(w, i)) {
      i += w.length;
      return { lit: w };
    }
    return fail(`Unexpected ${describe(i)}`, i);
  }

  function value(depth: number): JsonNode {
    if (depth > MAX_DEPTH) fail('JSON nested too deeply');
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const entries: Array<[string, JsonNode]> = [];
      ws();
      if (text[i] === '}') {
        i++;
        return { obj: entries };
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(`Expected a "quoted" key but found ${describe(i)}`, i);
        const k = str();
        ws();
        if (text[i] !== ':') fail(`Expected ':' after key but found ${describe(i)}`, i);
        i++;
        entries.push([k, value(depth + 1)]);
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return { obj: entries };
        }
        fail(`Expected ',' or '}' but found ${describe(i)}`, i);
      }
    }
    if (c === '[') {
      i++;
      const items: JsonNode[] = [];
      ws();
      if (text[i] === ']') {
        i++;
        return { arr: items };
      }
      for (;;) {
        items.push(value(depth + 1));
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return { arr: items };
        }
        fail(`Expected ',' or ']' but found ${describe(i)}`, i);
      }
    }
    if (c === '"') return { str: str() };
    if (c === 't') return word('true');
    if (c === 'f') return word('false');
    if (c === 'n') return word('null');
    if (c === '-' || isDigit(c)) return num();
    return fail(`Unexpected ${describe(i)}`, i);
  }

  ws();
  if (i >= n) fail('Empty input: no JSON value', i);
  const root = value(0);
  ws();
  if (i < n) fail(`Unexpected ${describe(i)} after the JSON value`, i);
  return root;
}

function cmpKey(a: [string, JsonNode], b: [string, JsonNode]): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function scalar(node: JsonNode): string {
  if ('str' in node) return JSON.stringify(node.str);
  if ('num' in node) return node.num;
  if ('lit' in node) return node.lit;
  throw new Error('not a scalar');
}

type Frame = { close: string } | { node: JsonNode; pad: string; prefix: string; suffix: string };

// Returns an array of output lines (no newline characters).
export function canonicalJsonLines(text: string): string[] {
  const root = parseJson(text);
  const out: string[] = [];
  // Iterative printer: avoids deep recursion on deeply nested data.
  const stack: Frame[] = [{ node: root, pad: '', prefix: '', suffix: '' }];
  while (stack.length) {
    const f = stack.pop()!;
    if ('close' in f) {
      out.push(f.close);
      continue;
    }
    const { node, pad, prefix, suffix } = f;
    if ('obj' in node) {
      if (node.obj.length === 0) {
        out.push(`${pad}${prefix}{}${suffix}`);
        continue;
      }
      out.push(`${pad}${prefix}{`);
      const sorted = node.obj.slice().sort(cmpKey); // Array.prototype.sort is stable
      stack.push({ close: `${pad}}${suffix}` });
      for (let k = sorted.length - 1; k >= 0; k--) {
        const [key, child] = sorted[k]!;
        stack.push({
          node: child,
          pad: pad + '  ',
          prefix: JSON.stringify(key) + ': ',
          suffix: k < sorted.length - 1 ? ',' : '',
        });
      }
    } else if ('arr' in node) {
      if (node.arr.length === 0) {
        out.push(`${pad}${prefix}[]${suffix}`);
        continue;
      }
      out.push(`${pad}${prefix}[`);
      stack.push({ close: `${pad}]${suffix}` });
      for (let k = node.arr.length - 1; k >= 0; k--) {
        stack.push({ node: node.arr[k]!, pad: pad + '  ', prefix: '', suffix: k < node.arr.length - 1 ? ',' : '' });
      }
    } else {
      out.push(`${pad}${prefix}${scalar(node)}${suffix}`);
    }
  }
  return out;
}
