import { describe, expect, it } from 'vitest';
import { saveLocalEdit } from '../src/editScope';
import { Embeds } from '../src/embeds';
import { guideItems } from '../src/guide';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations } from '../src/marks';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { fakeImage, FakeRenderer } from './support/fakeRenderer';
import { MemoryNotes } from './support/memoryNotes';
import { MemoryStorage } from './support/memoryStorage';

const note = 'Guide.md';

describe('Guide occurrences', () => {
  it('uses the live heading and instructions, excluding comments, examples, generated text and other sections', () => {
    const notes = new MemoryNotes().file('A.png', 'B 2.jpg', 'manual.pdf').note(note, 'Old instructions');
    const links = new Embeds(notes, (path) => !path.endsWith('.pdf'));
    const lines = [
      '---', 'cover: "![[A.png]]"', '---', '# Setup', 'Open the wizard.', '~~~md', '# Sample', '![[A.png]]', '~~~',
      '%% hidden ![[A.png]] %%', 'Use ![[A.png|300]] here.', '', '> [!image-text]- Image text',
      '> This is generated.', '', 'Choose Next.', '## Network', 'Check the settings.', '![New](B%202.jpg)',
      '## Appendix', '![[missing.png]] ![[manual.pdf]]',
    ];
    const items = guideItems(links, note, lines.join('\r\n'));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      number: 1, total: 2, heading: 'Setup', path: 'A.png',
      target: { note, selected: { line: 10, ch: 4, original: '![[A.png|300]]' } },
    });
    expect(items[0]!.instructions).toBe('Open the wizard.\nUse here.\nChoose Next.');
    expect(items[1]).toMatchObject({
      number: 2, total: 2, heading: 'Network', instructions: 'Check the settings.', path: 'B 2.jpg',
    });
    expect(guideItems(links, note, 'No images here.')).toEqual([]);
  });

  it('keeps the selected occurrence when a local copy shifts identical neighbours on one line', async () => {
    const storage = new MemoryStorage();
    const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
      originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle,
      legacyLineColour: defaultLineStyle.colour,
    }));
    storage.put('a.png', fakeImage('source'));
    const embed = '![[a.png|220]]';
    const notes = new MemoryNotes(storage.files).note(note, [embed, embed, embed].join(' ')).note('Other.md', embed);
    const links = new Embeds(notes, (path) => store.isScreenshot(path));
    const read = () => guideItems(links, note, notes.text(note));
    const middle = read()[1]!;
    expect(middle.target.identical).toHaveLength(3);
    const shot = (await store.load(middle.path)).frames[0]!;
    const state = emptyAnnotations();
    state.marks.push({ type: 'step', x: 10, y: 12, ...defaultStepStyle });
    const copy = await saveLocalEdit(store, notes, middle.path, { frames: [{ shot, state }], interval: 1000 },
      middle.target, 'occurrence');
    const updated = read();
    expect(updated.map((item) => item.path)).toEqual(['a.png', copy, 'a.png']);
    expect(notes.text('Other.md')).toBe(embed);
    const last = updated[2]!;
    const usage = links.usage(last.path, last.target, notes.text(note));
    expect(usage.ambiguous).toBe(false);
    expect(usage.selected?.ch).toBe(notes.text(note).lastIndexOf(embed));
    shot.image.close();
  });
});
