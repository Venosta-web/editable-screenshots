export const extractFormats = ['inline', 'block', 'quote'] as const;
export type ExtractFormat = typeof extractFormats[number];

function delimiter(text: string, minimum: number): string {
  let length = minimum;
  for (const run of text.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1);
  return '`'.repeat(length);
}

function inline(line: string): string {
  if (!line) return '';
  const ticks = delimiter(line, 1);
  // CommonMark removes one space at each end of a code span unless the entire span is spaces.
  const pad = /^[ `]|[ `]$/.test(line) && !/^ +$/.test(line) ? ' ' : '';
  return ticks + pad + line + pad + ticks;
}

function quote(line: string): string {
  if (!line) return '>';
  // Keep the selection literal, including examples of embeds, callouts, comments and fences.
  const literal = line.replace(/[\\`*_[\]<>~$]|%%|==|&(?=[#\w]+;)/g, '\\$&')
    .replace(/^(\s*)([-+#|])/, '$1\\$2')
    .replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
  // Four columns of indentation would start a code block and expose the Markdown escapes.
  // Encode only the first whitespace character, keeping its exact value in the rendered text.
  if (/^( {4}| {0,3}\t)/.test(literal)) {
    return '> ' + (literal[0] === '\t' ? '&#9;' : '&#32;') + literal.slice(1);
  }
  return '> ' + literal;
}

/** Separate spans keep a code span's newline normalization from flattening a command. */
export function extractedMarkdown(reviewed: string, format: ExtractFormat, language = ''): string {
  const text = reviewed.replace(/\r\n?/g, '\n');
  if (!text.trim()) return '';
  if (format === 'block') {
    const fence = delimiter(text, 3);
    const info = /^[a-z][\w+#.-]*$/i.test(language) ? language : '';
    return fence + info + '\n' + text + '\n' + fence;
  }
  const lines = text.split('\n');
  const render = format === 'inline' ? inline : quote;
  return lines.map((line, i) => render(line) + (line && lines[i + 1] ? '\\' : '')).join('\n');
}
