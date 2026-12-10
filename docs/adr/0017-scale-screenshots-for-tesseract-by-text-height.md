# 17. Scale Screenshots for Tesseract by the height of their text

Date: 2026-12-10

## Status

Accepted. Amends [ADR 0006](0006-bundle-a-wasm-ocr-engine.md) (how a Screenshot is prepared for Tesseract).

## Context

Tesseract read each Screenshot scaled up until its longest side reached 2400 pixels, at most 3×. Small crops and
dialogs were enlarged 3×, but a full-window Screenshot of about 1920 pixels only 1.25×, so its 11 pixel interface text
stayed too small and came out as fragments ("Facaces" for "Facades", a column of revision letters read as
"A» ®m 0» >» 0 0"). What Tesseract needs is text of a certain height, not an image of a certain size.

The text height is estimated from the pixels before any recognition, so it costs no second pass. Every pixel that
differs from the most common shade of its 32 pixel tile by at least 60 levels is ink, which treats dark and light
themes alike. Each connected patch of ink is a glyph; patches that are specks, pictures, long rules or hollow borders
are left out. Most glyphs in interface text are lowercase letters without ascenders, so the median glyph height is the
x-height. On the benchmark fixtures it gives 6 pixels for 11 pixel text, 7 for 13 pixel text and 12 for the phone
heading, in about 0.1 s for a 1920 × 1080 Screenshot. An image with more than one run of ink per 16 pixels is dithered
or a photo (interface text has at least 43); it isn't measured, which also bounds the time and memory measuring takes.

We added a dense 1920 × 1080 fixture with 11 pixel text and a navigation tree (`21-dense-full-window`) and measured
with `npm run benchmark:ocr -- --x-height <px>`, first scaling by the text height alone:

| Target x-height | Dense full window | Total word recall | Fixtures with fewer words than before |
| --- | ---: | ---: | ---: |
| Scaling by image size | 81.3% (182/224) | 90.1% (521/578) | – |
| 15 | 94.6% | 96.4% (557/578) | 1 |
| 16 | 89.3% | 94.1% (544/578) | 1 |
| 17 | 96.0% | 96.7% (559/578) | 0, but 6 junk lines on the checklist instead of 2 |
| 18 | 96.0% | 97.6% (564/578) | 0 |
| 19 | 96.0% | 97.1% (561/578) | 1 |
| 20 | 96.0% | 97.1% (561/578) | 1 |
| 22 | 96.0% | 97.1% (561/578) | 1 |
| 24 | 96.0% | 96.7% (559/578) | 2 |

The small crops and dialogs lost and gained words from one target to the next, and the phrase fixtures of the recall
test (`tests/ocrRecall.test.ts`) showed why: Tesseract's layout analysis read the whole button row of
`14-banners-buttons` at x-heights of 14, 16, 17 and 19 and dropped it at 15, 18, 20 and 22. Small Screenshots were
already enlarged 3×, which gives their text an x-height of about 20 pixels, so we kept that and let the text height
only add enlargement:

| Larger of both scales, target x-height | Total word recall | Phrases found (27 of 29 before) |
| --- | ---: | ---: |
| 18 | 97.6% (564/578) | 25 of 29 |
| 19 | 97.2% (562/578) | 27 of 29 |

Enlarging the dense fixture costs pixels: 3× gives 18.7 megapixels. Capping the prepared image at 8, 12, 16 and 20
megapixels read 87.9%, 96.4%, 96.0% and 97.8% of its words.

Windows OCR measured no better with text height: 94.3% to 95.0% of the words for targets from 12 to 18 pixels,
against 94.6% with its scaling by image size.

## Decision

Tesseract reads each Screenshot scaled up so its longest side reaches 2400 pixels, as before, and further where
needed so its x-height reaches 19 pixels, at most 3× in all. Larger text keeps its size, and a Screenshot whose text
can't be measured is scaled by its size alone. The prepared image never exceeds 6000 pixels a side or 16 megapixels,
which bounds the memory and time of one recognition; at that limit a 1920 × 1080 Screenshot is read at 2.78×.
Screenshots over 4000 pixels a side, which were shrunk to 4000, now keep their size up to 6000.

Windows OCR keeps its scaling by image size (ADR 0011).

The estimate and the scale live in `src/ocr/prepare.ts`, which the plugin, the benchmark and the recall test share.
The change raises the Recognition version to 5; following ADR 0010, older sections are read again only when the user
runs **Index embedded images**.

## Consequences

- Full-window Screenshots read nearly as well as small crops. On the benchmark, the dense fixture rises from 81.3% to
  96.0%, total word recall from 90.1% to 97.2% and no fixture finds fewer words; read with German as the second
  language, the English fixtures find 209 of 210 words instead of 204. Screenshots up to 800 pixels, such as small
  crops and dialogs, are scaled exactly as before.
  These measurements predate the line filter of ADR 0016. With both, word recall is the same and the benchmark
  finds no junk lines.
- Recognition of a large Screenshot takes longer. Read alone, the dense fixture takes about 1.5 times as long (7.4 s
  instead of 4.8 s on the development machine, starting the worker included), and the benchmark's peak memory rises
  from about 250 MB to about 270 MB.
- Tesseract's layout analysis stays sensitive to the exact scale. A change to the target or the estimate should be
  checked against the phrase fixtures as well as the quality fixtures.
- Text that is mostly capitals or digits measures taller than its x-height, so it is enlarged a little less.
- A Screenshot that is partly photo can be measured by the patches of the photo rather than its text. One that is
  mostly photo isn't measured and is scaled by its size.
- Indexing devices that use Windows OCR also see their sections counted as outdated, though a new read gives them the
  same text.
