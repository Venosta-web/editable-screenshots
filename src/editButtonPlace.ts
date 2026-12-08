// Where the Edit button sits on an embedded Screenshot, and what keeps it there. Nothing here touches Obsidian.

/** A rectangle in viewport pixels, as getBoundingClientRect gives it. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The Edit button's side, as styles.css draws it. */
export const buttonSize = 24;
/** How far the Edit button stays inside the image's edge. */
const inset = 6;
/** The space between the Edit button and Obsidian's own embed buttons. */
const gap = 4;

/** The Edit button's place as the `top` and `right` of a fixed element in a viewport `viewportWidth` wide. */
export interface Place {
  top: number;
  right: number;
}

/**
 * Where the Edit button goes on `image`. Its place is the image's top-right corner, unless Obsidian's own
 * embed buttons (`actions`) are there, as Live Preview's "Zoom in" and "Edit this block" are: then it sits
 * just left of them, or below them on an image too narrow for that, so neither covers the other.
 */
export function editButtonPlace(image: Box, actions: Box | null, viewportWidth: number): Place {
  const at = (left: number, top: number): Place => ({ top, right: viewportWidth - left - buttonSize });
  const corner = { left: image.right - inset - buttonSize, top: image.top + inset };
  if (!actions || !overlaps(corner, actions)) return at(corner.left, corner.top);
  const besideLeft = actions.left - gap - buttonSize;
  if (besideLeft >= image.left + inset) return at(besideLeft, (actions.top + actions.bottom - buttonSize) / 2);
  const below = actions.bottom + gap;
  if (below + buttonSize <= image.bottom - inset) return at(corner.left, below);
  // An image this small has no free place; it keeps the corner, as before Obsidian had these buttons.
  return at(corner.left, corner.top);
}

function overlaps(button: { left: number; top: number }, box: Box): boolean {
  return button.left < box.right && button.left + buttonSize > box.left
    && button.top < box.bottom && button.top + buttonSize > box.top;
}

/** The container of Obsidian's own buttons on an embed, such as "Zoom in" and "Edit this block". */
export const embedActionsSelector = '.embed-actions';

/**
 * Whether the Edit button of `image`, in `embed`, stays while the pointer is over `target`: on the image
 * itself, or on Obsidian's buttons of the same embed beside it, which the pointer may cross on its way.
 */
export function keepsEditButton(target: EventTarget | null, image: Element | null, embed: Element | null): boolean {
  if (!image || !target) return false;
  if (target === image) return true;
  const actions = typeof (target as Element).closest === 'function' ? (target as Element).closest(embedActionsSelector) : null;
  return !!actions && !!embed && embed.contains(actions);
}
