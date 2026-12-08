import { describe, expect, it } from 'vitest';
import { buttonSize, editButtonPlace, keepsEditButton, type Box } from '../src/editButtonPlace';

const viewportWidth = 1200;
const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
// The Edit button's own rectangle, from the place a fixed element is given.
const drawn = ({ top, right }: { top: number; right: number }): Box =>
  box(viewportWidth - right - buttonSize, top, viewportWidth - right, top + buttonSize);
const overlap = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

// Measured in Live Preview on Obsidian 1.15.1: a 600 × 360 Screenshot and its "Zoom in" and "Edit this block" buttons.
const image = box(416, 276, 1016, 636);
const actions = box(946, 284, 1008, 312);

describe('editButtonPlace', () => {
  it('takes the top-right corner of a Screenshot without Obsidian buttons, as in Reading view', () => {
    expect(drawn(editButtonPlace(image, null, viewportWidth))).toEqual(box(986, 282, 1010, 306));
  });

  it('sits left of Obsidian\'s buttons in Live Preview, level with them, without covering them', () => {
    const pen = drawn(editButtonPlace(image, actions, viewportWidth));
    expect(overlap(pen, actions)).toBe(false);
    expect(pen.right).toBeLessThanOrEqual(actions.left);
    expect(pen.top + pen.bottom).toBe(actions.top + actions.bottom);
    expect(pen.left).toBeGreaterThan(image.left);
  });

  it('keeps the corner when Obsidian\'s buttons are elsewhere or not drawn', () => {
    const corner = editButtonPlace(image, null, viewportWidth);
    expect(editButtonPlace(image, box(946, 600, 1008, 628), viewportWidth)).toEqual(corner);
    expect(editButtonPlace(image, box(0, 0, 0, 0), viewportWidth)).toEqual(corner);
  });

  it('goes below Obsidian\'s buttons on a Screenshot too narrow to fit beside them', () => {
    const narrow = box(916, 276, 1016, 436);
    const pen = drawn(editButtonPlace(narrow, actions, viewportWidth));
    expect(overlap(pen, actions)).toBe(false);
    expect(pen.top).toBeGreaterThanOrEqual(actions.bottom);
    expect(pen.left).toBeGreaterThan(narrow.left);
    expect(pen.bottom).toBeLessThan(narrow.bottom);
  });
});

// Just enough of an element for keepsEditButton.
function fakeElement(actions: object | null = null) {
  return { closest: (selector: string) => (selector === '.embed-actions' ? actions : null) };
}
function fakeEmbed(...children: object[]) {
  return { contains: (node: object) => children.includes(node) } as unknown as Element;
}

describe('keepsEditButton', () => {
  const img = fakeElement() as unknown as Element;
  const actionsBar = {};
  const editBlock = fakeElement(actionsBar);
  const embed = fakeEmbed(img, actionsBar);

  it('keeps the Edit button on its image', () => {
    expect(keepsEditButton(img, img, embed)).toBe(true);
  });

  it('keeps the Edit button while the pointer crosses Obsidian\'s buttons of the same embed', () => {
    expect(keepsEditButton(editBlock as unknown as EventTarget, img, embed)).toBe(true);
  });

  it('lets it go on Obsidian\'s buttons of another embed, or anywhere else', () => {
    const otherBar = {};
    expect(keepsEditButton(fakeElement(otherBar) as unknown as EventTarget, img, embed)).toBe(false);
    expect(keepsEditButton(fakeElement() as unknown as EventTarget, img, embed)).toBe(false);
    expect(keepsEditButton(null, img, embed)).toBe(false);
  });

  it('keeps nothing while the Edit button is hidden', () => {
    expect(keepsEditButton(editBlock as unknown as EventTarget, null, null)).toBe(false);
  });
});
