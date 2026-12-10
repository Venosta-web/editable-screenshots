import { describe, expect, it } from 'vitest';
import { framePickerNotes, listOnce } from '../src/noteImages';

describe('framePickerNotes', () => {
  it('uses the note the editor was opened from', () => {
    expect(framePickerNotes('Guide.md', 'Other.md', ['Other.md'])).toEqual(['Guide.md']);
  });
  it('falls back to the active note when it embeds the Screenshot', () => {
    expect(framePickerNotes(null, 'B.md', ['A.md', 'B.md'])).toEqual(['B.md']);
  });
  it('falls back to every Embedding note when the active note does not embed the Screenshot', () => {
    expect(framePickerNotes(null, 'Unrelated.md', ['B.md', 'A.md'])).toEqual(['A.md', 'B.md']);
    expect(framePickerNotes(null, null, ['B.md', 'A.md', 'B.md'])).toEqual(['A.md', 'B.md']);
  });
  it('offers no note for a Standalone image', () => {
    expect(framePickerNotes(null, 'Unrelated.md', [])).toEqual([]);
  });
});

describe('listOnce', () => {
  it('lists an item found in several groups only under the first', () => {
    const groups = [
      { note: 'A.md', items: ['x.png', 'y.png'] },
      { note: 'B.md', items: ['y.png', 'z.png'] },
      { note: 'C.md', items: ['x.png'] },
    ];
    expect(listOnce(groups, (item) => item)).toEqual([
      { note: 'A.md', items: ['x.png', 'y.png'] },
      { note: 'B.md', items: ['z.png'] },
      { note: 'C.md', items: [] },
    ]);
  });
});
