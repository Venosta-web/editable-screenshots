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

    expect(embeds.screenshotAt('note.md', line, line.indexOf('two'))).toBe('two space.png');
    expect(embeds.screenshotAt('note.md', line, line.indexOf('one'))).toBe('one.png');
    expect(embeds.screenshotAt('note.md', line, 0)).toBe('one.png');
    expect(embeds.screenshotAt('note.md', line, line.indexOf('doc'))).toBe('one.png');
    expect(embeds.screenshotAt('note.md', 'Just text, `![[one.png]]` in code.', 5)).toBeNull();
    expect(embeds.screenshotAt('note.md', '![[doc.pdf]]', 3)).toBeNull();
  });

  it('lists an animated image as a Screenshot: whether it can be a Frame is for the picker', () => {
    const notes = new MemoryNotes().file('moving.webp', 'moving.gif').note('note.md', '![[moving.webp]] ![[moving.gif]]');

    expect(embedsOf(notes).screenshotsIn('note.md')).toEqual(['moving.webp']);
  });
});
