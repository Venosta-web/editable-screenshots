# 18. Keep the automatic layout for Tesseract

Date: 2026-12-10

## Status

Accepted. Confirms the automatic layout chosen in
[ADR 0011](0011-read-text-with-windows-ocr-and-fall-back-to-tesseract.md); the Recognition version stays.

## Context

Tesseract reads each Screenshot with its automatic page segmentation (PSM 3), which expects pages of running text in
columns. Interface Screenshots are mostly scattered labels, buttons, fields and table cells, which its sparse-text
modes are made for: PSM 11, and PSM 12 with orientation detection. Issue #33 asked to compare them.

We measured each mode with `npm run benchmark:ocr -- --psm <mode>` on the quality fixtures, with text-height scaling
(ADR 0017). The phrases are from `tests/fixtures/ocr/cases.json`. We also tried reading every image in both modes and
keeping the reading whose Recognized text, after the filters of ADR 0010 and ADR 0016, holds more letters and digits.

| Screenshot | Automatic (3) | Sparse text (11) | Sparse text with OSD (12) | Both, keep the fuller |
| --- | ---: | ---: | ---: | ---: |
| German dialog | 13/15 | 14/15 | 14/15 | 14/15 |
| German cropped dialog | 24/27 | 24/27 | 24/27 | 24/27 |
| German dark settings | 42/43 | 42/43 | 42/43 | 42/43 |
| German drive properties | 59/59 | 59/59 | 59/59 | 59/59 |
| Full window with navigation tree | 98/98 | 92/98 | 92/98 | 98/98 |
| Dark settings | 81/82 | 82/82 | 82/82 | 81/82 |
| Phone browser crop | 4/4 | 4/4 | 4/4 | 4/4 |
| Checklist with icons | 26/26 | 26/26 | 26/26 | 26/26 |
| Dense full window | 215/224 | 203/224 | 198/224 | 215/224 |
| **Word recall** | **97.2% (562/578)** | **94.5% (546/578)** | **93.6% (541/578)** | **97.4% (563/578)** |
| Accented | 23/26 | 25/26 | 25/26 | 24/26 |
| Junk lines | 0 | 0 | 4 | 0 |
| Phrases | 27/29 | 22/29 | 24/29 | 27/29 |
| Benchmark time | 26 s | 27 s | 29 s | 42 s |

With `--second deu` the word recall is the same within one word.

Sparse text never finds light text on a dark or coloured background: on the banners and buttons fixture it finds 1 of
5 phrases, and it misses the title bars of full windows. Before text-height scaling, it found more words in total than
the automatic layout (345 against 339 of 354), but that gain came from small text that scaling now enlarges.

Reading in both modes finds one word more than the automatic layout alone, but takes about 1.6 times as long. The
dense full window then takes 11.1 seconds, over the 10 second limit in CONTRIBUTING.md.

## Decision

Tesseract keeps reading with the automatic layout alone. Neither sparse-text mode is used, alone or alongside it, and
the Recognition version stays at 5.

## Consequences

- Recognition time and the Recognized text don't change.
- `--psm <mode>` in the benchmark measures another layout mode alone. Compare the modes again after a change to
  preparation, such as inverting light text on dark backgrounds (issue #34): sparse text misses that text today, and
  that alone may change the result.

## Follow-up for Recognition version 7

The full Screenshot or Text recognition area still uses automatic layout. Tesseract can now retry
up to 12 individual rows or filename extensions in single-line mode. This leaves both sparse-text
modes unused. In the benchmark, `--psm` selects the full-page layout and retries stay single-line.

Tesseract.js 7 restores per-call parameters only after a successful read. If a retry failed on a
checklist, the same worker found just 25 of 98 words on the next full window. Specifying the layout
on each read restores all 98 words and keeps the checklist's first reading.
