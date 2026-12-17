import { describe, expect, it } from 'vitest';
import { extractedMarkdown, extractFormats } from '../src/extractedMarkdown';
import { noteEmbeds } from '../src/imageText';

describe('Reviewed text as Markdown', () => {
  it.each(extractFormats)('does not turn a blank selection into %s markup', (format) => {
    expect(extractedMarkdown('  \t\r\n ', format)).toBe('');
  });

  it.each([
    ['ping -c 4', '`ping -c 4`'],
    ['  München  ', '`   München   `'],
    ['`date`', '`` `date` ``'],
    ['``', '``` `` ```'],
    ['echo `date` now', '``echo `date` now``'],
    ['a\r\nb\n\n  \nc', '`a`\\\n`b`\n\n`  `\\\n`c`'],
  ])('delimits the inline command %j without changing the content', (source, expected) => {
    expect(extractedMarkdown(source, 'inline')).toBe(expected);
  });

  it('keeps the first and last newline, indentation, whitespace-only lines and internal fences', () => {
    const text = '\n\t```md  \n   \n````\n';
    expect(extractedMarkdown(text, 'block', 'bash')).toBe('`````bash\n' + text + '\n`````');
    expect(extractedMarkdown('echo hi', 'block')).toBe('```\necho hi\n```');
    expect(extractedMarkdown('echo hi', 'block', 'bash\n```')).toBe('```\necho hi\n```');
  });

  it('quotes literal text without turning backticks, embeds or generated markers into syntax', () => {
    expect(extractedMarkdown('1. First\n2) Second', 'quote')).toBe('> 1\\. First\\\n> 2\\) Second');
    const text = '  Grüß dich  \r\n`cmd`\n\n![[other.png]]\n[!image-text]  ';
    expect(extractedMarkdown(text, 'quote')).toBe([
      '>   Grüß dich  \\', '> \\`cmd\\`', '>', '> !\\[\\[other.png\\]\\]\\', '> \\[!image-text\\]  ',
    ].join('\n'));
  });

  it('keeps a deeply indented quote out of Markdown code blocks', () => {
    expect(extractedMarkdown('    ```\n\t&lt;\nDone', 'quote')).toBe(
      '> &#32;   \\`\\`\\`\\\n> &#9;\\&lt;\\\n> Done',
    );
  });

  it.each(extractFormats)('keeps examples in %s out of indexing and still finds the next image', (format) => {
    const text = 'echo `` ![[example.png]] <!--\n```\n%% ![](example.png)';
    const lines = extractedMarkdown(text, format).split('\n').map((line) => '>    ' + line);
    expect(noteEmbeds([...lines, '![[live.png]]'])).toEqual([
      { line: lines.length, ch: 0, original: '![[live.png]]', link: 'live.png' },
    ]);
  });
});
