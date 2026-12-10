# 12. Limit recognition with Text areas on each Screenshot, not a global setting

Date: 2026-12-09

## Status

Accepted

## Context

Many Screenshots show only a small part that matters, such as a dialog, an error message or one table, inside a
window full of tab strips, sidebars and photo backgrounds. The rest feeds Search with noise. Users want to say which
part of a Screenshot to read.

## Decision

The user draws one or more **Text areas** (rectangles) on a Screenshot in the editor. A Screenshot with Text areas
has only the text inside them recognized, area by area, joined top to bottom. A Screenshot without any is read whole,
as before. There is no global setting: drawing the first Text area opts that Screenshot in. The Text area tool shows
in the editor whenever Image text recognition is on.

A Text area is not a Mark. The note never shows it, and the editor draws it as a dashed, neutral outline. It is
stored in the marks JSON beside `crop` and `marks`, in the Original's coordinates, so it belongs to the Screenshot
and every Embedding note sees the same areas. Screenshot copies inherit it.

Recognition still reads the Screenshot as the note displays it (ADR 7). A Text area only limits which part of it is
read: anything outside the Crop reads nothing, and a Pixelation inside an area stays unreadable.

The Image text section's hidden comment records the Text areas the text was read from. A section whose areas differ
from the Screenshot's is out of date, and the text is recognized again right after the editor saves. A section
without recorded areas means "the whole Screenshot", so the recognition version is not raised (ADR 10).

## Considered options

- **A global mode, "Whole Screenshot" or "Only drawn areas".** In the second mode every Screenshot nobody has drawn
  on would lose its Recognized text and disappear from Search. Rejected as the default; later
  offered as an opt-in mode (ADR 18).
- **A visible Mark, such as a Highlight that also limits recognition.** It would force the user to show a frame
  just to steer OCR, and it would tie two unrelated purposes to one mark. Rejected.
- **Keep the areas only in the Image text section.** A section sits under one embed in one note, and the plugin may
  rewrite or remove it at any time. Areas would be lost, or differ between notes. Rejected.

## Consequences

- Saving a Screenshot that has only Text areas creates its Original and marks JSON, as a Crop alone does.
- The marks JSON and the hidden comment both gain a field. Older plugin versions must still read files that carry
  them, and they will simply read the whole Screenshot. An older version that saves the Screenshot in its editor
  drops the Text areas, because it writes back only the fields it knows.
- Turning recognition off hides the tool but keeps the areas, which apply again once recognition is back on.
