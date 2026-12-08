# Editable Screenshots

Marking up screenshots in Obsidian so the marks stay editable after saving.

## Language

### Images

**Screenshot**:
A PNG, JPEG or WebP image in the vault that the editor can open; any such image except an Original. Once edited, it shows its marks and crop drawn in.
_Avoid_: Image (when the editable kind is meant), picture, rendered screenshot

**Original**:
The copy of a Screenshot as it was before any mark or crop, kept beside it so the marks stay editable.
_Avoid_: Source image, backup

**Screenshot copy**:
A Screenshot made by duplicating another. On its first edit it gets its own Original and marks, copied from its source, and the two diverge from then on.
_Avoid_: Duplicate (unlike the OneNote add-in, a copy's marks stay editable)

**Orphaned Original**:
An Original whose Screenshot can no longer be found under its name, for example after a rename outside Obsidian.

**Fingerprint**:
The record, kept with the marks, of exactly how a Screenshot looked when the editor last saved it. A match pairs a renamed Screenshot or a Screenshot copy with its Original again.
_Avoid_: Hash, checksum

**Outside edit**:
A change to a Screenshot by another program after the editor last saved it, recognised because the Screenshot no longer matches its Fingerprint.

**Crop**:
The visible bounds of a Screenshot. Marks outside the bounds are kept and become visible again when the crop is widened.

### Marks

**Mark**:
An editable annotation on a Screenshot. Step markers, highlights, arrows and pixelation are kinds of marks.
_Avoid_: Annotation, markup

**Step marker**:
A numbered mark that identifies a step in a Screenshot. Its number reflects its place in the sequence of step markers. Each one keeps its own Step style.

**Step style**:
The size and the two colours of a Step marker: the fill of the circle and the ink of its number and ring. Size is Small, Medium or Large, and it grows with the width of the Crop. Colours come as a pair, picked from a fixed palette or chosen freely (custom).
_Avoid_: Theme, appearance

**Default step style**:
The Step style a new Step marker gets when it is placed. Changing it never changes Step markers already placed, and changing a placed Step marker never changes it.
_Avoid_: Last used style

**Highlight**:
A rectangular outline around an area of the Screenshot, with the interior left unfilled.
_Avoid_: Box, frame

**Arrow**:
A mark that points from a start to a tip at a small target.

**Pixelation**:
A mark that obscures part of a Screenshot by coarsening its pixels.
_Avoid_: Blur, redaction

**Secure pixelation**:
Pixelation that is also burned into the Original, so the clear pixels are kept nowhere. It can be moved, but the area it once covered stays coarse.

**Reversible pixelation**:
Pixelation that only the Screenshot shows; the Original keeps the clear pixels, so the pixelation can be removed without a trace.

### Editor

**Edit button**:
The pen control that appears on an embedded Screenshot under the pointer and opens it in the editor.
_Avoid_: Pen icon, edit icon, hover icon
