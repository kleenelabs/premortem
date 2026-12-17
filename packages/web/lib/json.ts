/** Pretty JSON that keeps arrays of plain values on one line (a 32-slot `state` stays one line),
 *  and remembers on which line, and between which columns, every value sits. */
export interface FormattedJson {
  lines: string[];
  /** path such as `accountUpdates[1].body.nonce` -> where it sits */
  spans: Map<string, { line: number; start: number; end: number }>;
}

const isPrim = (v: unknown) => v === null || typeof v !== 'object';
const MAX_INLINE = 40;

export function formatJson(root: unknown): FormattedJson {
  const lines: string[] = [];
  const spans = new Map<string, { line: number; start: number; end: number }>();

  // writes `value` at the end of the current last line (already holding the indent and the key)
  function write(value: unknown, path: string, indent: number, trailing: string) {
    const pad = '  '.repeat(indent);
    const cur = () => lines.length - 1;
    if (isPrim(value)) {
      const text = JSON.stringify(value);
      const start = lines[cur()]!.length;
      lines[cur()] += text + trailing;
      spans.set(path, { line: cur(), start, end: start + text.length });
    } else if (Array.isArray(value)) {
      if (value.length === 0) {
        lines[cur()] += '[]' + trailing;
        spans.set(path, { line: cur(), start: lines[cur()]!.length - 2 - trailing.length, end: lines[cur()]!.length - trailing.length });
      } else if (value.length <= MAX_INLINE && value.every(isPrim)) {
        const base = lines[cur()]!.length;
        let text = '[';
        value.forEach((v, i) => {
          const t = JSON.stringify(v);
          const start = base + text.length;
          spans.set(`${path}[${i}]`, { line: cur(), start, end: start + t.length });
          text += t + (i < value.length - 1 ? ', ' : '');
        });
        text += ']';
        lines[cur()] += text + trailing;
        spans.set(path, { line: cur(), start: base, end: base + text.length });
      } else {
        lines[cur()] += '[';
        spans.set(path, { line: cur(), start: lines[cur()]!.length - 1, end: lines[cur()]!.length });
        value.forEach((v, i) => {
          lines.push(pad + '  ');
          write(v, `${path}[${i}]`, indent + 1, i < value.length - 1 ? ',' : '');
        });
        lines.push(pad + ']' + trailing);
      }
    } else {
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length === 0) {
        lines[cur()] += '{}' + trailing;
        return;
      }
      lines[cur()] += '{';
      spans.set(path, { line: cur(), start: lines[cur()]!.length - 1, end: lines[cur()]!.length });
      entries.forEach(([k, v], i) => {
        lines.push(`${pad}  ${JSON.stringify(k)}: `);
        write(v, path ? `${path}.${k}` : k, indent + 1, i < entries.length - 1 ? ',' : '');
      });
      lines.push(pad + '}' + trailing);
    }
  }

  lines.push('');
  write(root, '', 0, '');
  return { lines, spans };
}
