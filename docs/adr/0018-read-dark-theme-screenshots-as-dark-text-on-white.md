# 18. Read dark-theme Screenshots as dark text on white

Date: 2026-12-10

## Status

Accepted. Amends [ADR 0006](0006-bundle-a-wasm-ocr-engine.md) and
[ADR 0017](0017-scale-screenshots-for-tesseract-by-text-height.md) (how a Screenshot is prepared for Tesseract).

## Context

Tesseract reads dark text on a light background best. Its LSTM engine already tries a line inverted when it reads it
with low confidence, so light text on dark is not lost outright, but its layout analysis sees the dark page as it is.
The two dark fixtures read well (98.8% and 97.7% of their words), yet both are sparse settings pages.

We added a dense 1920 × 1080 dark window with 11 pixel text (`22-dense-dark-window`, a ticket list with a navigation
tree and a details pane in several shades of near-black) and a light page with a dark sidebar
(`23-mixed-dark-sidebar`), and later a dark window with a light dialog over it (`24-dark-light-dialog`). The dark
window read 84.8% of its words: Tesseract dropped the Priority and Team columns of its table and the status bar
entirely, at every confidence. The same scene rendered with the light colours of `21-dense-full-window` read 94.2%.

We measured with `npm run benchmark:ocr` on the quality fixtures:

| Preparation of a mostly dark Screenshot | Dense dark window | Dark settings | German dark settings |
| --- | ---: | ---: | ---: |
| As it is (version 5) | 84.8% (218/257) | 98.8% (81/82) | 97.7% (42/43) |
| Inverted | 84.4% (217/257) | 98.8% (81/82) | 95.3% (41/43) |
| Inverted, the median tile background stretched to white | 92.6% (238/257) | – | – |
| Inverted, each pixel divided by the background around it | 100.0% (257/257) | 97.6% (80/82) | 97.7% (42/43) |

Inverting alone made no difference: the inverted page is not black on white but dark gray on several light grays, one
for each panel (238 for the page, 251 for the sidebar, 229 for the header row), with less contrast than the light
theme. Dividing each pixel by the background around it turns every panel white and keeps the text dark. The
background is the most common shade of each 32 pixel tile, which the x-height estimate already finds (ADR 0017),
interpolated between tile centres so it changes smoothly. The dark settings lost the second word of a `Manage folders`
button that was already read as `anage folders`, and gained two short fragments from a toggle switch: one word fewer
than before, the only fixture that lost any.

A light panel in a dark Screenshot, such as a dialog, has a dark background once inverted. Dividing by it turned the
panel and its text alike white: the dark window with a light dialog read 60.7% of its words instead of 98.2%. So no
pixel is brightened more than twice; a light panel then stays inverted, light text on dark, as Tesseract read every
dark Screenshot before, and the fixture reads 100.0%.

Dividing every Screenshot by its background, light ones included, lowered the light dense window from 96.0% to 89.3%
and the light page with a dark sidebar from 97.5% to 84.7%, so light Screenshots are left as they are.

A Screenshot counts as dark when more than half of its tiles have a background darker than 128. The light page with
a dark sidebar (a quarter of its width) is not, and reads exactly as before. Inverting each region by its own
background would split text at the border between a dark and a light region; we did not try it.

## Decision

Before Tesseract reads a Screenshot, it is converted to grayscale, as before. When more than half of its 32 pixel
tiles have a dark background, it is inverted and each pixel is divided by the inverted background around it, at most
doubling it, so its text is dark on white. Any other Screenshot is read as before.

Windows OCR reads Screenshots as they are (ADR 0011).

The step lives in `src/ocr/prepare.ts` (`invertDark` in `PrepareOptions`), which the plugin, the benchmark and the
recall test share; `npm run benchmark:ocr -- --invert no` reads dark Screenshots as they are. The change raises the
Recognition version to 6; following ADR 0010, older sections are read again only when the user runs
**Index embedded images**.

## Consequences

- Dense dark-theme Screenshots read as well as light ones. On the benchmark the dense dark window rises from 84.8% to
  100.0%, the dark fixtures together from 396 to 435 of 438 words, and total word recall to 98.0% (989/1009). Light
  Screenshots and the light page with a dark sidebar read exactly as before; the phrase fixtures still find 27 of 29.
  The dark settings read one word fewer (80 of 82).
- Dark Screenshots are read faster, because Tesseract no longer retries their lines inverted: the dark settings take
  about 2.5 s instead of 6.4 s. Read alone, the dense dark window takes 6.6 to 8.4 s and 270 MB, within the limits in
  CONTRIBUTING.
- A light region in a mostly dark Screenshot, such as a dialog or a light preview beside a dark editor, is inverted to
  light text on dark, which Tesseract reads as it read every dark Screenshot before.
- Coloured controls on a dark background, such as toggle switches, stand out more after the division and can be read
  as short fragments.
- Indexing devices that use Windows OCR also see their sections counted as outdated, though a new read gives them the
  same text.
