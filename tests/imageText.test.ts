import { describe, expect, it } from 'vitest';
import {
  countImageText, embedLinks, embeddedScreenshots, escapeLine, imageTextSections, joinFrameTexts, recognitionVersion, tidyText, withImageText,
  withoutImageText, type ImageText,
} from '../src/imageText';

// Every link that ends in an image extension is a Screenshot at `img/<link>`.
const resolve = (link: string) => (/\.(png|jpe?g|webp)$/i.test(link) ? `img/${link.split('/').pop() ?? link}` : null);
const text = (body: string, fingerprint = 'ab12', languages = 'eng+deu', recognition = 2): ImageText => ({ fingerprint, languages, areas: '', recognition, text: body });

describe('embedLinks', () => {
  it('finds wiki and Markdown embeds in order, without size or heading', () => {
    expect(embedLinks('see ![alt](a%20b.png) and ![[c.webp|300]] or ![[d.png#x]]')).toEqual(['a b.png', 'c.webp', 'd.png']);
  });
  it('skips links, inline code and web images', () => {
    expect(embedLinks('[[a.png]] `![[b.png]]` ![x](https://example.com/c.png)')).toEqual([]);
  });
  it('reads Markdown targets in angle brackets', () => {
    expect(embedLinks('![](<Anhänge/Bild 1.png>)')).toEqual(['Anhänge/Bild 1.png']);
  });
});

describe('withImageText', () => {
  it('writes a collapsed section beneath the embed', () => {
    const note = '# Fix\n\n![[err.png]]\nAfter.';
    expect(withImageText(note, resolve, () => text('Job failed: status 137'))).toBe(
      '# Fix\n\n![[err.png]]\n\n> [!image-text]- Image text\n> <!-- fingerprint: ab12 languages: eng+deu -->\n> <!-- recognition: 2 -->\n'
        + '> Job failed: status 137\n\nAfter.',
    );
  });

  it('gives the same output when run again, character for character', () => {
    const once = withImageText('![[a.png]]\n\n- ![[b.png]]\n> ![[c.png]]\n', resolve, (path) => text(`text of ${path}\n\nsecond line`));
    expect(withImageText(once, resolve, (path) => imageTextSections(once, resolve).get(path) ?? null)).toBe(once);
  });

  it('keeps a section inside the list item or quote of its embed', () => {
    const out = withImageText('- ![[a.png]]\n> ![[b.png]]', resolve, () => text('x'));
    expect(out.split('\n')).toEqual([
      '- ![[a.png]]', '', '  > [!image-text]- Image text', '  > <!-- fingerprint: ab12 languages: eng+deu -->', '  > <!-- recognition: 2 -->', '  > x', '',
      '> ![[b.png]]', '>', '> > [!image-text]- Image text', '> > <!-- fingerprint: ab12 languages: eng+deu -->', '> > <!-- recognition: 2 -->', '> > x', '>',
    ]);
  });

  it('keeps the next line out of the section', () => {
    const out = withImageText('![[a.png]]\n![[a.png]]\ntext', resolve, () => text('x'));
    expect(out.split('\n').slice(-3)).toEqual(['', '![[a.png]]', 'text']);
    expect(withoutImageText(out)).toBe('![[a.png]]\n![[a.png]]\ntext');
  });

  it('removes a section with the blank lines it was written with, also before a blank line', () => {
    const note = '![[a.png]]\n\nAfter\n';
    const out = withImageText(note, resolve, () => text('x'));
    expect(out).toContain('> x\n\n\nAfter');
    expect(withoutImageText(out)).toBe(note);
  });

  it('writes one section per Screenshot, beneath its first embed', () => {
    const out = withImageText('![[a.png]]\n![[a.png]]', resolve, () => text('x'));
    expect(countImageText(out)).toBe(1);
    expect(out.indexOf('[!image-text]')).toBeLessThan(out.lastIndexOf('![[a.png]]'));
  });

  it('removes the section of an embed that is gone', () => {
    const before = withImageText('![[a.png]]\n\n![[b.png]]', resolve, () => text('x'));
    const edited = before.replace('![[a.png]]', 'removed');
    const after = withImageText(edited, resolve, (path) => imageTextSections(edited, resolve).get(path) ?? null);
    expect(after).toBe(withImageText('removed\n\n![[b.png]]', resolve, () => text('x')));
  });

  it('leaves embeds in fenced code, tables and other notes alone', () => {
    const note = '```\n![[a.png]]\n```\n| ![[b.png]] |\n![[doc.pdf]]';
    expect(withImageText(note, resolve, () => text('x'))).toBe(note);
  });

  it('leaves a note without Screenshots as it was', () => {
    const note = 'Line one\n\n> quote\n';
    expect(withImageText(note, resolve, () => text('x'))).toBe(note);
  });

  it('writes several Screenshots on one line in order', () => {
    const out = withImageText('![[a.png]] ![[b.png]]', resolve, (path) => text(path));
    const sections = imageTextSections(out, resolve);
    expect([...sections.keys()]).toEqual(['img/a.png', 'img/b.png']);
    expect(sections.get('img/b.png')?.text).toBe('img/b.png');
  });
});

describe('imageTextSections', () => {
  it('does not give a different Screenshot the removed embed’s pending recognition', () => {
    const pending = { ...text('', '', '', 3), pending: true as const };
    const saved = text('Text from b');
    const note = withImageText('![[a.png]] ![[b.png]]\n', resolve, (path) => path === 'img/a.png' ? pending : saved);
    const edited = note.replace('![[a.png]] ', '');
    expect([...imageTextSections(edited, resolve)]).toEqual([['img/b.png', saved]]);
  });

  it('copies newer sections as written, including extra hidden metadata', () => {
    const note = '![[a.png]]\n\n> [!image-text]- Image text\n'
      + `> <!-- fingerprint: ab12 languages: eng -->\n> <!-- recognition: ${recognitionVersion + 1} -->\n`
      + '> <!-- extra metadata -->\n> Searchable text\n\n';
    const existing = imageTextSections(note, resolve);
    expect(withImageText(note, resolve, (path) => existing.get(path) ?? null)).toBe(note);
  });

  it('reads the Fingerprint, languages and text back', () => {
    const out = withImageText('![[a.png]]', resolve, () => text('# not a heading\n[[not a link]] $5 <b>', 'ff00', 'eng'));
    expect(imageTextSections(out, resolve).get('img/a.png')).toEqual(text('# not a heading\n[[not a link]] $5 <b>', 'ff00', 'eng'));
  });
  it('ignores a section in fenced code', () => {
    expect(imageTextSections('![[a.png]]\n```\n> [!image-text]- Image text\n```', resolve).size).toBe(0);
  });
  it('reads a section written before recognition versions as version 1', () => {
    const old = '![[a.png]]\n\n> [!image-text]- Image text\n> <!-- fingerprint: ab12 languages: eng+deu -->\n> Old text\n';
    expect(imageTextSections(old, resolve).get('img/a.png')).toEqual(text('Old text', 'ab12', 'eng+deu', 1));
  });
  it('keeps the recognition version out of the text', () => {
    const out = withImageText('![[a.png]]', resolve, () => text('Line one\nLine two'));
    expect(imageTextSections(out, resolve).get('img/a.png')?.text).toBe('Line one\nLine two');
  });
  it('keeps the fingerprint line exactly as plugin versions before recognition versions read it', () => {
    const out = withImageText('![[a.png]]', resolve, () => text('x'));
    expect(out.split('\n')[3]).toMatch(/^> <!-- fingerprint: ([0-9a-f]+) languages: ([a-z_+]*) -->$/);
  });
});

describe('withoutImageText', () => {
  it('restores the note as it was before any section', () => {
    const note = '# A\n\n![[a.png]]\n- ![[b.png]]\n> ![[c.png]]\nend\n';
    expect(withoutImageText(withImageText(note, resolve, () => text('x\ny')))).toBe(note);
  });
});

describe('escapeLine', () => {
  it('keeps Recognized text from becoming Markdown', () => {
    expect(escapeLine('# Title')).toBe('\\# Title');
    expect(escapeLine('- item')).toBe('\\- item');
    expect(escapeLine('1. step')).toBe('\\1. step');
    expect(escapeLine('see [[note]] and ![x](y)')).toBe('see \\[[note]] and \\![x\\](y)');
    expect(escapeLine('cost $5 #tag <div> --> %%')).toBe('cost \\$5 \\#tag \\<div> \\--> \\%%');
    expect(escapeLine('C:\\Temp')).toBe('C:\\\\Temp');
  });
  it('leaves ordinary text alone', () => {
    expect(escapeLine('Job failed: quokkaflux daemon exited with status 137')).toBe('Job failed: quokkaflux daemon exited with status 137');
  });
});

describe('tidyText', () => {
  it('drops trailing spaces and empty lines at the ends', () => {
    expect(tidyText('\n a  \n\nb \n\n')).toBe(' a\n\nb');
  });
});

describe('embeddedScreenshots', () => {
  it('lists each Screenshot once, ignoring the text inside sections', () => {
    const out = withImageText('![[a.png]]\n![[b.png]]\n![[a.png]]', resolve, () => text('![[c.png]]'));
    expect(embeddedScreenshots(out, resolve)).toEqual(['img/a.png', 'img/b.png']);
  });
});

describe('joinFrameTexts', () => {
  it('keeps Frame order, a blank line apart, and leaves out Frames without text', () => {
    expect(joinFrameTexts(['Step one  \n', '', '\n\n', 'Step two\nNext'])).toBe('Step one\n\nStep two\nNext');
    expect(joinFrameTexts(['', ''])).toBe('');
  });
});

describe('Text areas in Image text sections', () => {
  const note = '![[a.png]]\n';
  it('are written on the fingerprint line and read back', () => {
    const content = { ...text('Only this'), areas: '0,20,50,30;50,200,100,50' };
    const out = withImageText(note, resolve, () => content);
    expect(out).toContain('<!-- fingerprint: ab12 languages: eng+deu areas: 0,20,50,30;50,200,100,50 -->');
    expect(imageTextSections(out, resolve).get('img/a.png')).toEqual(content);
  });
  it('are written for each Frame of a Screenshot sequence', () => {
    const content = { ...text('Frame text'), areas: '0,20,50,30/all/none' };
    expect(imageTextSections(withImageText(note, resolve, () => content), resolve).get('img/a.png')).toEqual(content);
  });
  it('record when nothing is to be read', () => {
    const content = { ...text(''), areas: 'none' };
    expect(imageTextSections(withImageText(note, resolve, () => content), resolve).get('img/a.png')?.areas).toBe('none');
  });
  it('are left out for a whole Screenshot, as before', () => {
    expect(withImageText(note, resolve, () => text('All'))).toContain('<!-- fingerprint: ab12 languages: eng+deu -->');
  });
  it('make the line one that plugin versions before them do not take for a fingerprint', () => {
    const before = /^<!-- fingerprint: ([0-9a-f]+) languages: ([a-z_+]*) -->$/;
    const line = withImageText(note, resolve, () => ({ ...text('x'), areas: '1,2,3,4' })).split('\n')[3]?.replace(/^> /, '') ?? '';
    expect(line).toMatch(/^<!-- fingerprint/);
    expect(before.test(line)).toBe(false);
  });
});
