import { describe, expect, it } from 'vitest';
import { prepareCaption } from '../src/caption';
import { EditSession } from '../src/editSession';
import { Embeds } from '../src/embeds';
import { withImageText, withoutImageText } from '../src/imageText';
import { instructionMarkdown, type InstructionFormat } from '../src/instructions';
import { emptyAnnotations, type StepMark } from '../src/marks';
import { defaultStepStyle } from '../src/stepStyle';
import type { Shot } from '../src/store/store';
import { MemoryNotes } from './support/memoryNotes';

const columns = { step: 'Step', setting: 'Setting', value: 'Expected value' };
const step = (x: number): StepMark => ({ type: 'step', x, y: 40, ...defaultStepStyle });
function shot(...marks: StepMark[]): Shot {
  return {
    image: { width: 640, height: 480, close() {} },
    state: { ...emptyAnnotations(), marks },
  } as unknown as Shot;
}

function session(...frames: Shot[]) {
  return new EditSession({
    frames, interval: 1000, startingNumber: 4,
    still: frames.length === 1 ? { path: 'screen.png', fingerprint: 'source', original: null, marks: null } : undefined,
  }, (frame) => ({ ...frame }));
}

function preview(edit: EditSession, format: InstructionFormat = 'numbered', caption = '') {
  return instructionMarkdown(caption, format, edit.instructionSteps(), columns);
}

describe('Written instructions', () => {
  it('reserves numbers across a cropped gap and an undescribed step in another Frame', () => {
    const edit = session(shot(step(20), step(500), step(80)), shot(step(10), step(50)));
    const entries = edit.instructionSteps();
    entries[0]!.draft.description = 'Choose **DNS**\nUse the menu.';
    entries[1]!.draft.description = 'Hidden text';
    entries[2]!.draft.description = 'Apply';
    entries[4]!.draft.description = 'Verify';
    edit.change(() => { edit.frame.state.crop = { x: 0, y: 0, w: 320, h: 240 }; });
    expect(preview(edit)).toBe('- **4.** Choose **DNS**\n  Use the menu.\n- **6.** Apply\n- **8.** Verify');
    expect(preview(edit, 'checklist', 'Setup')).toBe(
      'Setup\n\n- [ ] **4.** Choose **DNS**\n  Use the menu.\n- [ ] **6.** Apply\n- [ ] **8.** Verify');
    expect(preview(edit, 'caption', 'Setup')).toBe('Setup');
    edit.moveFrame(1, 0);
    expect(edit.instructionSteps().map(({ number, frame }) => [number, frame])).toEqual([[4, 0], [5, 0], [6, 1], [8, 1]]);
    expect(preview(edit)).toMatch(/^- \*\*5\.\*\* Verify/);
    edit.undo();
    edit.undo();
    expect(preview(edit)).toContain('- **5.** Hidden text');
  });

  it('tracks identical markers through reordering, later writing, insertion, deletion and undo', () => {
    const a = step(40), b = step(40);
    const edit = session(shot(a, b));
    edit.instructionSteps()[0]!.draft.description = 'First';
    edit.orderSteps({ move: a, to: b });
    edit.instructionSteps()[0]!.draft.description = 'Second';
    expect(preview(edit)).toBe('- **4.** Second\n- **5.** First');
    edit.undo();
    expect(preview(edit)).toBe('- **4.** First\n- **5.** Second');
    edit.redo();
    expect(preview(edit)).toBe('- **4.** Second\n- **5.** First');
    edit.orderSteps({ insert: step(30), anchor: edit.instructionSteps()[0]!.step, side: 'before' });
    expect(preview(edit)).toBe('- **5.** Second\n- **6.** First');
    edit.change(() => { edit.frame.state.marks.splice(1, 1); });
    expect(preview(edit)).toBe('- **5.** First');
    edit.undo();
    expect(preview(edit)).toBe('- **5.** Second\n- **6.** First');
    edit.redo();
    expect(preview(edit)).toBe('- **5.** First');
  });

  it('keeps multiline settings, pre-escaped pipes and inline code in their table cells', () => {
    const edit = session(shot(step(30), step(60)));
    expect(preview(edit, 'table', 'Network')).toBe('Network');
    const entries = edit.instructionSteps();
    entries[0]!.draft.description = 'Name|alias\r\nBackup';
    entries[0]!.draft.value = '`A|B` and C\\|D and E\\\\|F';
    entries[1]!.draft.value = 'Off';
    expect(preview(edit, 'table', 'Network')).toBe([
      'Network', '', '| Step | Setting | Expected value |', '| --- | --- | --- |',
      '| 4 | Name\\|alias<br>Backup | `A\\|B` and C\\|D and E\\\\\\|F |', '| 5 |  | Off |',
    ].join('\n'));
    expect(preview(edit)).toBe('- **4.** Name|alias\n  Backup');
  });

  it('keeps drafts private to a session and makes independent duplicates', () => {
    const original = step(40);
    const frame = shot(original);
    const edit = session(frame);
    edit.instructionSteps()[0]!.draft.description = 'Select server';
    expect(edit.dirty).toBe(false);
    expect(edit.canUndo).toBe(false);
    expect(JSON.stringify(edit.edited())).not.toContain('Select server');
    expect(preview(session(frame))).toBe('');
    edit.duplicate([original], { x: 0, y: 0, w: 640, h: 480 });
    expect(preview(edit)).toBe('- **4.** Select server\n- **5.** Select server');
    edit.instructionSteps()[1]!.draft.description = 'Save';
    edit.duplicateFrame(0);
    edit.instructionSteps()[2]!.draft.description = 'Verify';
    expect(preview(edit)).toBe('- **4.** Select server\n- **5.** Save\n- **6.** Verify\n- **7.** Save');
    edit.undo();
    expect(preview(edit)).toBe('- **4.** Select server\n- **5.** Save');
    edit.redo();
    expect(preview(edit)).toContain('- **6.** Verify');
  });

  it('inserts under the selected repeat and preserves hand edits through renumbering and reindexing', async () => {
    const note = 'Guide.md', path = 'screen.png', wiki = '![[screen.png]]';
    const source = [wiki, 'First caption', wiki, 'Keep this'].join('\n');
    const notes = new MemoryNotes().file(path).note(note, source);
    const links = new Embeds(notes, () => true);
    const edit = session(shot(step(20)));
    edit.instructionSteps()[0]!.draft.description = 'Select the adapter';
    const target = links.atCursor(note, source, { line: 2, ch: 1 })!.target;
    const insert = await prepareCaption(notes, target, path, { prefix: '', text: preview(edit) });
    await insert(path);
    expect(notes.text(note)).toBe([wiki, 'First caption', wiki, '', '- **4.** Select the adapter', '', 'Keep this'].join('\n'));
    const edited = notes.text(note).replace('the adapter', '**Ethernet**');
    notes.note(note, edited);
    edit.setStartingNumber(12);
    expect(preview(edit)).toBe('- **12.** Select the adapter');
    const indexed = withImageText(notes.text(note), (link) => notes.resolve(link, note), () => ({
      fingerprint: 'changed', languages: 'eng', recognition: 7, areas: '', text: 'Updated OCR',
    }));
    expect(withoutImageText(indexed)).toBe(edited);
    notes.note(note, indexed);
    const line = indexed.split('\n').lastIndexOf(wiki);
    const reopened = links.atCursor(note, indexed, { line, ch: 1 })!.target;
    const again = await prepareCaption(notes, reopened, path, { prefix: '', text: preview(edit, 'checklist') });
    await again(path);
    expect(withoutImageText(notes.text(note))).toBe([
      wiki, 'First caption', wiki, '', '- [ ] **12.** Select the adapter', '', '', '- **4.** Select **Ethernet**', '', 'Keep this',
    ].join('\n'));
  });

  it('carries a description to the replacement capture and back', () => {
    const edit = session(shot(step(40)));
    edit.instructionSteps()[0]!.draft.description = 'Save';
    expect(edit.replace(shot())).toBe(true);
    expect(preview(edit)).toBe('- **4.** Save');
    edit.instructionSteps()[0]!.draft.description = 'Save as';
    edit.undo();
    expect(preview(edit)).toBe('- **4.** Save as');
  });
});
