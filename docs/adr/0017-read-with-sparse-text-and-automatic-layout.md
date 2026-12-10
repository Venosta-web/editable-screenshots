# 17. Read with the sparse-text and the automatic layout

Date: 2026-12-10

## Status

Accepted. Changes how Tesseract reads in [ADR 0011](0011-read-text-with-windows-ocr-and-fall-back-to-tesseract.md);
Windows OCR is unchanged.

## Context

Tesseract read every Screenshot with its automatic page segmentation (PSM 3), which expects pages of running text in
columns. Interface Screenshots are mostly scattered labels, buttons, fields and table cells, which its sparse-text
modes (PSM 11, and PSM 12 with orientation detection) are made for.

We measured each mode with `npm run benchmark:ocr -- --psm <mode>` on the quality fixtures:

| Screenshot | Automatic (3) | Sparse text (11) | Sparse text with OSD (12) |
| --- | ---: | ---: | ---: |
| German dialog | 13/15 | 14/15 | 14/15 |
| German cropped dialog | 24/27 | 24/27 | 24/27 |
| German dark settings | 40/43 | 43/43 | 43/43 |
| German drive properties | 59/59 | 59/59 | 59/59 |
| Full window with navigation tree | 94/98 | 93/98 | 93/98 |
| Dark settings | 79/82 | 82/82 | 82/82 |
| Phone browser crop | 4/4 | 4/4 | 4/4 |
| Checklist with icons | 26/26 | 26/26 | 26/26 |
| **Word recall** | **95.8% (339/354)** | **97.5% (345/354)** | **97.5% (345/354)** |
| Accented | 23/26 | 25/26 | 25/26 |
| Junk lines | 1 | 1 | 1 |

ADR 0011 turned sparse text down because it added garbage. That was measured before the confidence and noise
filters (ADR 0010, ADR 0016) and before these fixtures. After the filters, it adds no junk line on them, though it
still reads words from photos (see Consequences). PSM 12 reads the same as PSM 11 and needs orientation data the
plugin doesn't ship. Sparse text also reads a table
row by row, where the automatic layout read it column by column.

Sparse text never finds light text on a dark or coloured background, which the automatic layout does. It misses the
title bar of the navigation-tree window, and on the phrase fixtures (`tests/fixtures/ocr/cases.json`) it finds 1 of
the 5 phrases on coloured banners and buttons instead of 5, and 22 of 29 phrases in all instead of 27. Light text on
colour is common in interfaces, so sparse text alone would make that kind of Screenshot clearly worse.

Which mode reads more can't be told before reading: an image where sparse text misses the banners looks no different
from one where it finds everything. A fallback that reads again only when the first reading finds little has nothing
to measure "little" against, so each image is read in both modes and the readings compared.

| Each Screenshot read with | Word recall | Accented | Junk lines | Phrase fixtures |
| --- | ---: | ---: | ---: | ---: |
| Automatic layout (version 4) | 95.8% (339/354) | 23/26 | 1 | 27/29 |
| Sparse text | 97.5% (345/354) | 25/26 | 1 | 22/29 |
| Both, keeping the reading with more text | 97.7% (346/354) | 25/26 | 1 | 27/29 |
| Both, adding the automatic layout's new lines to sparse text | 98.0% (347/354) | 25/26 | 1 | 27/29 |

With `--second deu` the numbers are the same. A larger local set of 15 Screenshots, including photos of screens,
agrees: 61 of 69 phrases with the automatic layout, 57 with sparse text, 62 with both.

## Decision

Tesseract reads each image, or each Text area (ADR 0012), first with sparse text (PSM 11) and then with the automatic
layout (PSM 3), and keeps the reading whose Recognized text, after the filters of ADR 0010 and ADR 0016, holds more
letters and digits. On a tie, sparse text wins. `readTesseractLines` in `src/ocr/tesseract.ts` reads both, and
`fullestReading` in `src/ocr/prepare.ts` picks one; the plugin, the benchmark and the recall test share them.

Merging the two readings found one word more, but repeats every line both modes read differently, and recognized
more words the Screenshots don't show, so one reading is kept whole.

The change raises the Recognition version to 5. Following ADR 0010, older sections are read again only when the user
runs **Index embedded images**.

## Consequences

- Interface Screenshots are read more fully, and no fixture finds fewer words than with the automatic layout alone.
- Tesseract takes about twice as long for each Screenshot: the benchmark's 15 Screenshots took 52 s instead of 28 s.
  Recognition runs in the background, once for each Screenshot and Recognition version.
- On a photo of a screen, sparse text can read the photo's texture as words and still win by the amount of text. On
  the local set, one such photo went from 0 of 6 recognized words not in the image to 11 of 21. Tune the choice
  against the benchmark rather than going back to one mode.
- A Screenshot that mixes many light-on-colour lines with many sparse labels loses whichever its weaker mode found
  alone. Reading inverted areas better (issue #34) would narrow the gap between the modes.
