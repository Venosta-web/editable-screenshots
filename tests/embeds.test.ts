import { describe, expect, it } from 'vitest';
import { Embeds, refreshImages, refreshedSource } from '../src/embeds';
import { defaultLineStyle } from '../src/lineStyle';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { FakeRenderer } from './support/fakeRenderer';
import { MemoryNotes } from './support/memoryNotes';
import { MemoryStorage } from './support/memoryStorage';

const vault = 'app://2d6350/C:/Vault';
const saved = `${vault}/Attachments/Sample.png?1796721390885`;

describe('refreshedSource', () => {
  it('moves an image of the Screenshot to its current version', () => {
    expect(refreshedSource(`${vault}/Attachments/Sample.png?1796721322409`, saved)).toBe(saved);
  });
  it('leaves an image that already shows the current version', () => {
    expect(refreshedSource(saved, saved)).toBeNull();
  });
  it('leaves images of other files, even ones whose name starts the same', () => {
    expect(refreshedSource(`${vault}/Attachments/Other.png?1796721322409`, saved)).toBeNull();
    expect(refreshedSource(`${vault}/Attachments/Sample.png.png?1796721322409`, saved)).toBeNull();
    expect(refreshedSource(`${vault}/Sample.png?1796721322409`, saved)).toBeNull();
  });
  it('moves an image that was given the address without a modification time', () => {
    expect(refreshedSource(`${vault}/Attachments/Sample.png`, saved)).toBe(saved);
  });
  it('leaves an image without an address', () => {
    expect(refreshedSource(null, saved)).toBeNull();
    expect(refreshedSource('', saved)).toBeNull();
  });
});

// Just enough of an image and a document for refreshImages.
function fakeImage(src: string | null) {
  return {
    src,
    getAttribute(name: string) { return name === 'src' ? this.src : null; },
    setAttribute(name: string, value: string) { if (name === 'src') this.src = value; },
  };
}
function fakeDocument(images: ReturnType<typeof fakeImage>[]): Document {
  return { querySelectorAll: (selector: string) => (selector === 'img' ? images : []) } as unknown as Document;
}

describe('refreshImages', () => {
  it('redraws the embeds of the saved Screenshot in every window, popouts included', () => {
    const main = [fakeImage(`${vault}/Attachments/Sample.png?1`), fakeImage(`${vault}/Attachments/Other.png?1`)];
    const popout = [fakeImage(`${vault}/Attachments/Sample.png?1`), fakeImage(null)];
    expect(refreshImages([fakeDocument(main), fakeDocument(popout)], saved)).toBe(2);
    expect(main.map((image) => image.src)).toEqual([saved, `${vault}/Attachments/Other.png?1`]);
    expect(popout.map((image) => image.src)).toEqual([saved, null]);
  });
});

/** Embeds over these notes, with the store saying what counts as a Screenshot. */
function embedsOf(notes: MemoryNotes): Embeds {
  const store = new ScreenshotStore(new MemoryStorage(), new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  }));
  return new Embeds(notes, (path) => store.isScreenshot(path));
}

describe('Embeds', () => {
  it('counts a note that only links to a Screenshot as no Embedding note', () => {
    const notes = new MemoryNotes().file('shot.png')
      .note('embeds.md', '![[shot.png]]')
      .note('links.md', 'See [[shot.png]].');

    expect(embedsOf(notes).notesEmbedding('shot.png')).toEqual(['embeds.md']);
  });

  it('counts only Markdown notes as Embedding notes', () => {
    const notes = new MemoryNotes().file('shot.png')
      .note('board.canvas', '![[shot.png]]')
      .note('note.md', '![[shot.png]]');

    expect(embedsOf(notes).notesEmbedding('shot.png')).toEqual(['note.md']);
  });

  it('resolves each embed from the note that holds it', () => {
    const notes = new MemoryNotes().file('a/shot.png', 'b/shot.png')
      .note('a/note.md', '![[shot.png]]')
      .note('b/note.md', '![](shot.png)');
    const embeds = embedsOf(notes);

    expect(embeds.notesEmbedding('a/shot.png')).toEqual(['a/note.md']);
    expect(embeds.screenshotsIn('b/note.md')).toEqual(['b/shot.png']);
    expect(embeds.screenshotFor('shot.png', 'a/note.md')).toBe('a/shot.png');
  });

  it('lists Embedding notes by path', () => {
    const notes = new MemoryNotes().file('shot.png')
      .note('zeta.md', '![[shot.png]]')
      .note('Alpha.md', '![[shot.png]]')
      .note('mid/beta.md', '![[shot.png]]');

    expect(embedsOf(notes).notesEmbedding('shot.png')).toEqual(['Alpha.md', 'mid/beta.md', 'zeta.md']);
  });

  it('lists the Screenshots a note embeds in its order, each once, and nothing else', () => {
    const notes = new MemoryNotes().file('b.png', 'a.webp', 'doc.pdf', 'other.md', '_originals/a.png')
      .note('note.md', '![[b.png]] ![[doc.pdf]]\n![](a.webp) ![[other.md]]\n![[a.webp]] ![[_originals/a.png]]');

    expect(embedsOf(notes).screenshotsIn('note.md')).toEqual(['b.png', 'a.webp']);
  });

  it('ignores an embed of a file that does not exist', () => {
    const notes = new MemoryNotes().file('here.png').note('note.md', '![[gone.png]] ![[here.png]]');
    const embeds = embedsOf(notes);

    expect(embeds.screenshotsIn('note.md')).toEqual(['here.png']);
    expect(embeds.notesEmbedding('gone.png')).toEqual([]);
    expect(embeds.screenshotFor('gone.png', 'note.md')).toBeNull();
  });

  it('finds the Screenshot embedded under the cursor, else the first on its line', () => {
    const notes = new MemoryNotes().file('one.png', 'two space.png', 'doc.pdf').note('note.md', '');
    const embeds = embedsOf(notes);
    const line = 'See ![[one.png|200]] and ![shot](two%20space.png) or ![[doc.pdf]].';

    const at = (text: string, ch: number) => embeds.atCursor('note.md', text, { line: 0, ch })?.path ?? null;
    expect(at(line, line.indexOf('two'))).toBe('two space.png');
    expect(at(line, line.indexOf('one'))).toBe('one.png');
    expect(at(line, 0)).toBe('one.png');
    expect(at(line, line.indexOf('doc'))).toBe('one.png');
    expect(at('Just text, `![[one.png]]` in code.', 5)).toBeNull();
    expect(at('![[doc.pdf]]', 3)).toBeNull();
  });

  it('lists an animated image as a Screenshot: whether it can be a Frame is for the picker', () => {
    const notes = new MemoryNotes().file('moving.webp', 'moving.gif').note('note.md', '![[moving.webp]] ![[moving.gif]]');

    expect(embedsOf(notes).screenshotsIn('note.md')).toEqual(['moving.webp']);
  });
});

describe('Screenshot usage', () => {
  const shot = 'Network settings.png';
  const guide = 'Guides/Setup.md';
  const wiki = '![[Network settings.png|240]]';
  const markdown = '![Settings|120](Network%20settings.png)';

  it.each([wiki, markdown])('counts each %s separately, even on one line', (link) => {
    const frame = '_originals/demo.frames/frame-1.png';
    const notes = new MemoryNotes().file(shot, frame, 'demo.webp')
      .note('Reference.md', link)
      .note(guide, ['# Install', link + ' and ' + link, '[[Network settings.png]]', '[link](Network%20settings.png)'].join('\n'))
      .note('Examples.md', ['`' + link + '`', '~~~markdown', link, '~~~', '```', link, '```'].join('\n'))
      .note('Sequence.md', '![[demo.webp]] ![[' + frame + ']]')
      .note('board.canvas', link);
    const embeds = embedsOf(notes);
    const usage = embeds.usage(shot);
    expect(usage).toMatchObject({ total: 3, selected: null, ambiguous: false });
    expect(usage.notes.map(({ note, occurrences }) => [note, occurrences.length])).toEqual([[guide, 2], ['Reference.md', 1]]);
    expect(usage.notes[0]?.occurrences).toMatchObject([
      { line: 1, ch: 0, original: link }, { line: 1, ch: link.length + 5, original: link },
    ]);
    expect(embeds.screenshotsIn(guide)).toEqual([shot]);
    expect(embeds.usage(frame).total).toBe(0);
    expect(notes.reads).toEqual([]);
  });

  it('uses the live cursor at the boundary between two embeds before the cache catches up', () => {
    const embeds = embedsOf(new MemoryNotes().file(shot).note(guide, ''));
    const text = 'Intro\n' + wiki + markdown;
    const match = embeds.atCursor(guide, text, { line: 1, ch: wiki.length });
    expect(match?.path).toBe(shot);
    expect(embeds.usage(shot, match?.target, text)).toMatchObject({
      total: 2, selected: { line: 1, ch: wiki.length, original: markdown }, ambiguous: false,
    });
    expect(embeds.atCursor(guide, '~~~\n' + wiki + '\n~~~', { line: 1, ch: 2 })).toBeNull();
  });

  it('matches the clicked image by live preview position or by its order within a reading section', () => {
    const text = wiki + '\n\n' + markdown + ' ' + wiki;
    const embeds = embedsOf(new MemoryNotes().file(shot).note(guide, text));
    for (const location of [
      { line: 2, ch: markdown.length + 1 },
      { lineStart: 2, lineEnd: 2, index: 1, count: 2 },
    ]) {
      const target = embeds.rendered(guide, text, shot, location);
      const usage = embeds.usage(shot, target);
      expect(usage.selected).toBe(usage.notes[0]?.occurrences[2]);
      expect(usage.ambiguous).toBe(false);
    }
    const incomplete = embeds.rendered(guide, text, shot, { lineStart: 2, lineEnd: 2, index: 0, count: 1 });
    expect(embeds.usage(shot, incomplete)).toMatchObject({ selected: null, ambiguous: true });
    expect(embeds.usage(shot, embeds.rendered(guide, text, shot, null)).ambiguous).toBe(true);
  });

  it('keeps uniquely sized markup selected when prose and other embeds move', () => {
    const text = wiki + ' ' + markdown;
    const notes = new MemoryNotes().file(shot).note(guide, text);
    const embeds = embedsOf(notes);
    const target = embeds.rendered(guide, text, shot, { line: 0, ch: 0 });
    notes.note(guide, 'Intro\n' + text + '\n' + wiki.replace('240', '360'));
    expect(embeds.usage(shot, target)).toMatchObject({
      total: 3, selected: { line: 1, ch: 0, original: wiki }, ambiguous: false,
    });
    notes.note(guide, text + wiki);
    expect(embeds.usage(shot, target)).toMatchObject({ selected: null, ambiguous: true });
  });

  it('flags an ambiguous selection when an identical embed takes its place or its source changes', () => {
    const text = wiki + ' ' + wiki;
    const notes = new MemoryNotes().file(shot).note(guide, text);
    const embeds = embedsOf(notes);
    const target = embeds.rendered(guide, text, shot, { line: 0, ch: 0 });
    expect(embeds.usage(shot, target, text + '\nMore prose').ambiguous).toBe(false);
    for (const changed of [wiki, '', wiki + ' ' + text, text.replace('240', '360')]) {
      notes.note(guide, changed);
      expect(embeds.usage(shot, target)).toMatchObject({ selected: null, ambiguous: true });
    }
  });
});
