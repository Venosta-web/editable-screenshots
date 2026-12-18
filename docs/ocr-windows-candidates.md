# Windows OCR preparation for Search

**The 3× scale cap alone is the best candidate for a follow-up.** Across 26 Screenshots it recovered nine
more exact words and two more identifiers than current Windows OCR. It reduced extra words from
35 to 34 and junk lines from four to two. It took 1.75× the current native read time across six
reads. The plugin keeps its current 2× cap, language selection and Tesseract fallback.

The main trade-offs are a lost German label and variable timing. The 3× cap missed `Geräte` in
the German dialog and took 2.02× native time in one run. The two settings together found the
most words of any Windows path but left just 67 ms below the 2× limit on average.

## What Search found

Both runs gave identical counts for every Screenshot and path. All five paths found all 29
Search phrases. The differences show up in individual words and technical identifiers.

| Total | Windows OCR | 3× cap | Invert dark | Both | Tesseract |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search phrases | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 |
| Exact words | 1334/1404 | 1343/1404 | 1334/1404 | 1347/1404 | 1368/1404 |
| Accented | 60/62 | 59/62 | 60/62 | 59/62 | 62/62 |
| Extra words | 35 | 34 | 33 | 33 | 15 |
| Junk lines | 4 | 2 | 3 | 2 | 0 |
| Exact terms | 124/156 | 128/156 | 127/156 | 129/156 | 140/156 |
| Identifiers | 19/49 | 21/49 | 21/49 | 22/49 | 33/49 |
| Wrong terms | 25 | 19 | 20 | 18 | 12 |
| Extra terms | 31 | 29 | 30 | 29 | 5 |

- **3× cap** recovered one missing occurrence of `fileserver01` and the word `PowerShell` in `04-terminal.png`.
  It matched 100/104 words there, up from 97, with four extras instead of seven. It also
  corrected the case of `Öfen` in `26-german-dark.png`. On the dense dark window it fell
  from 251 to 247 words. The missing `Geräte` in `19-german-dialog.png` cost one accented word.
- **Invert dark** recovered `serverol.lab.test` in the terminal JPEG and raised its identifier
  count from four to six. It lost a word on `04-terminal.png` and added two extra words on the
  terminal PNG. It improved strict terms by three but tied the current full-suite word count.
- **Both** gained 13 words and three identifiers over current Windows OCR. The terminal JPEG
  rose from 22 to 24 words. The dense dark window lost two words and gained two extras.
  Both larger-scale paths gained three words on each file list but still matched only three
  of nine identifiers per image. Splitting `Report_2027.xlsx` can preserve its words while
  losing the filename.
- **Tesseract** led the 3× cap by 25 words and 12 identifiers and read all 62 accented words.
  It matched 11/13 identifiers on each terminal image, against 6/13 and 5/13 with the 3× cap.
  All Windows paths kept `server01` inside the Text recognition area, which Tesseract omitted.
  They also matched seven of eight words in the Crop against Tesseract’s five. Tesseract
  produced 19 fewer extra words than the 3× cap, no junk lines and took about 4.8× as long.

## Timing and decision

For [issue #74](https://github.com/Venosta-web/editable-screenshots/issues/74), a candidate must
improve exact word matches across all 26 Screenshots without adding wrong words or junk lines
overall. Strict terms and identifiers provide separate checks. The time limit is twice the current native time
for the same workload. The forward run put the 3× cap just over the limit, so the second run
reversed the order of the five paths. The combined comparison weights each of the six reads equally.

| Path | Forward reads (ms) | Reverse reads (ms) | Mean forward (ms) | Mean reverse (ms) | Mean of six (ms) | vs Windows OCR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Windows OCR | 3871 / 3752 / 3704 | 4538 / 4439 / 4535 | 3776 | 4504 | 4140 | 1.00× |
| 3× cap | 7497 / 7737 / 7635 | 6823 / 6809 / 6918 | 7623 | 6850 | 7237 | 1.75× |
| Invert dark | 4728 / 5019 / 4622 | 4883 / 4894 / 4851 | 4790 | 4876 | 4833 | 1.17× |
| Both | 9231 / 9538 / 8813 | 7482 / 7234 / 6977 | 9194 | 7231 | 8213 | 1.98× |
| Tesseract | 40257 / 38159 / 41199 | 30524 / 30105 / 29975 | 39872 | 30201 | 35037 | 8.46× |

The 3× cap took 2.02× and 1.52× native time in the two runs. Combining it with inversion took
2.43× and 1.61×. Both larger-scale paths met the 2× limit on average and reduced wrong terms,
extra words and junk lines. Neither stayed under 2× in both orders. The 3× cap alone leaves about
a second of headroom on average. Adding inversion costs almost that entire second for four
more words and one more identifier. These results describe one device. Before changing the
default, check the timing on another Windows device and investigate the German dialog regression.

Startup was separate. German used `de-DE` for every Windows path and `deu+eng` for Tesseract.
English used `en-US` and `eng` respectively.

| Path | German forward / reverse (ms) | English forward / reverse (ms) |
| --- | ---: | ---: |
| Windows OCR | 661 / 676 | 854 / 346 |
| 3× cap | 598 / 650 | 560 / 341 |
| Invert dark | 644 / 672 | 383 / 366 |
| Both | 669 / 692 | 309 / 712 |
| Tesseract | 315 / 290 | 348 / 230 |

## Visibility checks

No excluded terms appeared in **90 timed reads** across five paths, three boundary fixtures
and six reads per path. Every path used the same flattened Crop and Pixelation. The only
input to preparation for `29-recognition-area.png` was the 360 × 74 rectangle at (10, 10)
with 12 pixels of repeated edges. The benchmark fails a path if even one read returns an
excluded term, including inside another word or with changed case.

| Screenshot | Excluded terms | Reads with a match |
| --- | --- | ---: |
| 29-recognition-area.png | `serverol`, `8448` | 0/30 |
| 30-crop.png | `Archive`, `Budget-03.xlsx` | 0/30 |
| 31-pixelation.png | `HiddenKey`, `ZX9042` | 0/30 |

As a control, all five paths read both excluded terms when given the whole recognition-area
PNG in memory. The control changed no fixtures and contributes no score or timing. To repeat it,
use a temporary copy of the PNG and `exact-cases.json` containing only that entry. Remove just
`area` from the copy, keeping `excluded`. Run `npm run benchmark:ocr -- --exact <folder>` for
Tesseract. Add `--engine windows` for the native baseline, then try `--max-scale 3`,
`--invert yes` and both together with that engine. Each control should fail with both terms flagged.

## Reproduce the comparison

The [offline comparison](../CONTRIBUTING.md#evaluate-windows-preparation-settings) ran on 18 December
2026 on one Windows 11 Pro 26H2 device, build 10.0.26300.10253, x64, Intel Core i7-1185G7, Node v26.14.0.
Install the locked dependencies with `npm ci`. From the repository root, with other heavy workloads
stopped, run the commands in sequence.

```sh
npm run benchmark:ocr:compare -- --candidates
npm run benchmark:ocr:compare -- --candidates --reverse
```

All paths used Editable Screenshots 0.7.4 at `5557c92d1eb0d97e3f1f98974dfa97670a6a4e6f`
(Recognition version 7), with the benchmark changes accompanying this report. The only fixture changes
were lists identifying technical terms in the existing transcriptions. To reproduce this run,
use the checkout containing this report. The reports go to `ocr-benchmark/out/candidates.md` and
`ocr-benchmark/out/candidates-reversed.md`.

| Path | Preparation before recognition |
| --- | --- |
| Windows OCR | Grayscale with a 4000 px target on the long side, at most 2× enlargement, 9000 px side limit, no x-height scaling or inversion |
| 3× cap | Raise only the maximum enlargement to 3×. A 1920 px window reaches 4000 px and a 460 px terminal reaches 1380 px. |
| Invert dark | Keep the 2× cap. On mostly dark images, invert and normalize local backgrounds using the plugin’s [dark-theme preparation](adr/0018-read-dark-theme-screenshots-as-dark-text-on-white.md). |
| Both | Raise the cap to 3× and enable the same dark-theme preparation. |
| Tesseract | Bundled Tesseract.js 7.0.0 with verified `language-data-4.0.0-best-int`, 2400 px target, 19 px x-height, 3× cap, 6000 px side and 16 MP limits, dark-theme preparation, automatic layout, character checks, retries and confidence filtering |

Each path read the same eight German and 18 English Screenshots. Windows had `de-DE` and
`en-US` installed. Each native run selected the requested language. Tesseract read `deu+eng`
and `eng`. The first run used table order within each language group. The second reversed that
order while keeping the fixtures in place. No fallback results count as Windows OCR. The
experiment changes no plugin code or Language data.

The [paired benchmark](ocr-comparison.md) contributes 15 PNGs, six with Search phrases.
The [exact fixtures](../tests/fixtures/ocr/exact-cases.json) add seven PNGs and four JPEGs.
All 26 count toward the case-insensitive word score, which preserves accents and counts
duplicate or wrong words as extras. Search checks each term as a case-insensitive substring.
Only the 11 single-column fixtures have a strict reading order. Their exact terms keep case
and punctuation. Identifiers are a subset of those terms. Substitutions and insertions appear
as wrong and extra terms respectively. These overlap the word errors and should be read separately.

For each path and language group the clock starts afresh after startup and one warm-up on
the first Screenshot. Each Screenshot has three consecutive timed reads. They include preparation,
PNG encoding, recognition, retries and filtering. Loading, decoding, selecting the area and scoring
are outside the timer. The first read supplies the scores. Each total for reads 1, 2 and 3 sums
the corresponding read across all 26 Screenshots. Per-run means use unrounded timings.

## Results by Screenshot

Each row shows the scores shared by both runs and the mean of three reads in each run.
Words and accented words use the word score. Terms and IDs use strict alignment.
A dash means there were no expected items for that check. Only the first table has Search
phrases and only the second has strict terms.

### Quality and Search fixtures

| Screenshot | Path | Words | Accented | Extra words | Junk lines | Search phrases | Mean ms (forward / reverse) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 02-settings-dark.png | Windows OCR | 82/82 | — | 0 | 0 | 5/5 | 326 / 422 |
| 02-settings-dark.png | 3× cap | 82/82 | — | 0 | 0 | 5/5 | 725 / 588 |
| 02-settings-dark.png | Invert dark | 82/82 | — | 0 | 0 | 5/5 | 455 / 478 |
| 02-settings-dark.png | Both | 82/82 | — | 0 | 0 | 5/5 | 972 / 648 |
| 02-settings-dark.png | Tesseract | 82/82 | — | 3 | 0 | 5/5 | 2536 / 1838 |
| 04-terminal.png | Windows OCR | 97/104 | — | 7 | 0 | 5/5 | 332 / 444 |
| 04-terminal.png | 3× cap | 100/104 | — | 4 | 0 | 5/5 | 913 / 634 |
| 04-terminal.png | Invert dark | 96/104 | — | 8 | 0 | 5/5 | 484 / 448 |
| 04-terminal.png | Both | 100/104 | — | 4 | 0 | 5/5 | 939 / 649 |
| 04-terminal.png | Tesseract | 102/104 | — | 0 | 0 | 5/5 | 3716 / 2608 |
| 08-windows-settings-de-dark.png | Windows OCR | 42/43 | 3/3 | 1 | 0 | 5/5 | 342 / 360 |
| 08-windows-settings-de-dark.png | 3× cap | 42/43 | 3/3 | 1 | 0 | 5/5 | 564 / 581 |
| 08-windows-settings-de-dark.png | Invert dark | 42/43 | 3/3 | 1 | 0 | 5/5 | 426 / 417 |
| 08-windows-settings-de-dark.png | Both | 42/43 | 3/3 | 1 | 0 | 5/5 | 573 / 624 |
| 08-windows-settings-de-dark.png | Tesseract | 43/43 | 3/3 | 0 | 0 | 5/5 | 1717 / 1881 |
| 10-cropped-dialog.png | Windows OCR | 25/27 | 1/1 | 2 | 0 | 4/4 | 42 / 42 |
| 10-cropped-dialog.png | 3× cap | 25/27 | 1/1 | 2 | 0 | 4/4 | 62 / 66 |
| 10-cropped-dialog.png | Invert dark | 25/27 | 1/1 | 2 | 0 | 4/4 | 44 / 41 |
| 10-cropped-dialog.png | Both | 25/27 | 1/1 | 2 | 0 | 4/4 | 64 / 75 |
| 10-cropped-dialog.png | Tesseract | 26/27 | 1/1 | 1 | 0 | 4/4 | 779 / 816 |
| 12-form-with-marks.png | Windows OCR | 29/33 | — | 2 | 2 | 5/5 | 187 / 244 |
| 12-form-with-marks.png | 3× cap | 29/33 | — | 1 | 1 | 5/5 | 549 / 470 |
| 12-form-with-marks.png | Invert dark | 29/33 | — | 2 | 2 | 5/5 | 234 / 247 |
| 12-form-with-marks.png | Both | 29/33 | — | 1 | 1 | 5/5 | 642 / 485 |
| 12-form-with-marks.png | Tesseract | 29/33 | — | 0 | 0 | 5/5 | 1529 / 846 |
| 14-banners-buttons.png | Windows OCR | 44/44 | — | 0 | 0 | 5/5 | 210 / 261 |
| 14-banners-buttons.png | 3× cap | 44/44 | — | 0 | 0 | 5/5 | 539 / 445 |
| 14-banners-buttons.png | Invert dark | 44/44 | — | 0 | 0 | 5/5 | 265 / 245 |
| 14-banners-buttons.png | Both | 44/44 | — | 0 | 0 | 5/5 | 733 / 493 |
| 14-banners-buttons.png | Tesseract | 44/44 | — | 0 | 0 | 5/5 | 1470 / 1130 |
| 16-workspace-tree.png | Windows OCR | 96/98 | — | 0 | 0 | — | 365 / 311 |
| 16-workspace-tree.png | 3× cap | 97/98 | — | 0 | 0 | — | 558 / 565 |
| 16-workspace-tree.png | Invert dark | 96/98 | — | 0 | 0 | — | 363 / 358 |
| 16-workspace-tree.png | Both | 97/98 | — | 0 | 0 | — | 645 / 599 |
| 16-workspace-tree.png | Tesseract | 98/98 | — | 0 | 0 | — | 2811 / 2033 |
| 17-phone-heading.png | Windows OCR | 4/4 | — | 0 | 0 | — | 19 / 23 |
| 17-phone-heading.png | 3× cap | 4/4 | — | 0 | 0 | — | 42 / 37 |
| 17-phone-heading.png | Invert dark | 4/4 | — | 0 | 0 | — | 27 / 29 |
| 17-phone-heading.png | Both | 4/4 | — | 0 | 0 | — | 73 / 49 |
| 17-phone-heading.png | Tesseract | 4/4 | — | 0 | 0 | — | 103 / 82 |
| 18-checklist.png | Windows OCR | 26/26 | — | 1 | 1 | — | 79 / 99 |
| 18-checklist.png | 3× cap | 26/26 | — | 1 | 1 | — | 202 / 190 |
| 18-checklist.png | Invert dark | 26/26 | — | 1 | 1 | — | 96 / 102 |
| 18-checklist.png | Both | 26/26 | — | 1 | 1 | — | 289 / 189 |
| 18-checklist.png | Tesseract | 26/26 | — | 0 | 0 | — | 919 / 610 |
| 19-german-dialog.png | Windows OCR | 15/15 | 10/10 | 0 | 0 | — | 44 / 40 |
| 19-german-dialog.png | 3× cap | 14/15 | 9/10 | 2 | 0 | — | 66 / 80 |
| 19-german-dialog.png | Invert dark | 15/15 | 10/10 | 0 | 0 | — | 45 / 41 |
| 19-german-dialog.png | Both | 14/15 | 9/10 | 2 | 0 | — | 69 / 80 |
| 19-german-dialog.png | Tesseract | 15/15 | 10/10 | 0 | 0 | — | 458 / 389 |
| 20-german-drive-properties.png | Windows OCR | 54/59 | 10/12 | 2 | 0 | — | 91 / 77 |
| 20-german-drive-properties.png | 3× cap | 54/59 | 10/12 | 2 | 0 | — | 125 / 154 |
| 20-german-drive-properties.png | Invert dark | 54/59 | 10/12 | 2 | 0 | — | 89 / 99 |
| 20-german-drive-properties.png | Both | 54/59 | 10/12 | 2 | 0 | — | 137 / 154 |
| 20-german-drive-properties.png | Tesseract | 59/59 | 12/12 | 0 | 0 | — | 1159 / 1238 |
| 21-dense-full-window.png | Windows OCR | 203/224 | — | 4 | 0 | — | 503 / 629 |
| 21-dense-full-window.png | 3× cap | 205/224 | — | 3 | 0 | — | 741 / 689 |
| 21-dense-full-window.png | Invert dark | 203/224 | — | 4 | 0 | — | 667 / 687 |
| 21-dense-full-window.png | Both | 205/224 | — | 3 | 0 | — | 955 / 708 |
| 21-dense-full-window.png | Tesseract | 216/224 | — | 6 | 0 | — | 5829 / 4096 |
| 22-dense-dark-window.png | Windows OCR | 251/257 | — | 1 | 0 | — | 508 / 639 |
| 22-dense-dark-window.png | 3× cap | 247/257 | — | 2 | 0 | — | 705 / 751 |
| 22-dense-dark-window.png | Invert dark | 251/257 | — | 1 | 0 | — | 670 / 743 |
| 22-dense-dark-window.png | Both | 249/257 | — | 3 | 0 | — | 891 / 797 |
| 22-dense-dark-window.png | Tesseract | 257/257 | — | 0 | 0 | — | 8307 / 5317 |
| 23-mixed-dark-sidebar.png | Windows OCR | 118/118 | — | 0 | 0 | — | 212 / 273 |
| 23-mixed-dark-sidebar.png | 3× cap | 118/118 | — | 0 | 0 | — | 551 / 531 |
| 23-mixed-dark-sidebar.png | Invert dark | 118/118 | — | 0 | 0 | — | 322 / 301 |
| 23-mixed-dark-sidebar.png | Both | 118/118 | — | 0 | 0 | — | 641 / 545 |
| 23-mixed-dark-sidebar.png | Tesseract | 118/118 | — | 0 | 0 | — | 3002 / 2071 |
| 24-dark-light-dialog.png | Windows OCR | 55/56 | — | 1 | 1 | — | 202 / 261 |
| 24-dark-light-dialog.png | 3× cap | 56/56 | — | 0 | 0 | — | 608 / 459 |
| 24-dark-light-dialog.png | Invert dark | 55/56 | — | 0 | 0 | — | 275 / 286 |
| 24-dark-light-dialog.png | Both | 56/56 | — | 0 | 0 | — | 724 / 514 |
| 24-dark-light-dialog.png | Tesseract | 56/56 | — | 0 | 0 | — | 1863 / 1260 |

### German labels, identifiers and boundaries

| Screenshot | Path | Words | Accented | Extra words | Junk lines | Terms | IDs | Wrong terms | Extra terms | Mean ms (forward / reverse) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 25-german-light.jpg | Windows OCR | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 35 / 34 |
| 25-german-light.jpg | 3× cap | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 54 / 59 |
| 25-german-light.jpg | Invert dark | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 38 / 30 |
| 25-german-light.jpg | Both | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 51 / 67 |
| 25-german-light.jpg | Tesseract | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 259 / 282 |
| 25-german-light.png | Windows OCR | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 31 / 25 |
| 25-german-light.png | 3× cap | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 46 / 50 |
| 25-german-light.png | Invert dark | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 29 / 29 |
| 25-german-light.png | Both | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 50 / 52 |
| 25-german-light.png | Tesseract | 19/19 | 11/11 | 0 | 0 | 19/19 | — | 0 | 0 | 240 / 291 |
| 26-german-dark.jpg | Windows OCR | 20/20 | 7/7 | 0 | 0 | 20/20 | — | 0 | 0 | 37 / 35 |
| 26-german-dark.jpg | 3× cap | 20/20 | 7/7 | 0 | 0 | 20/20 | — | 0 | 0 | 51 / 62 |
| 26-german-dark.jpg | Invert dark | 20/20 | 7/7 | 0 | 0 | 20/20 | — | 0 | 0 | 32 / 33 |
| 26-german-dark.jpg | Both | 20/20 | 7/7 | 0 | 0 | 20/20 | — | 0 | 0 | 61 / 57 |
| 26-german-dark.jpg | Tesseract | 20/20 | 7/7 | 0 | 0 | 20/20 | — | 0 | 0 | 300 / 303 |
| 26-german-dark.png | Windows OCR | 20/20 | 7/7 | 0 | 0 | 19/20 | — | 1 | 0 | 42 / 33 |
| 26-german-dark.png | 3× cap | 20/20 | 7/7 | 0 | 0 | 20/20 | — | 0 | 0 | 51 / 47 |
| 26-german-dark.png | Invert dark | 20/20 | 7/7 | 0 | 0 | 19/20 | — | 1 | 0 | 33 / 36 |
| 26-german-dark.png | Both | 20/20 | 7/7 | 0 | 0 | 20/20 | — | 0 | 0 | 45 / 52 |
| 26-german-dark.png | Tesseract | 20/20 | 7/7 | 0 | 0 | 20/20 | — | 0 | 0 | 312 / 282 |
| 27-terminal-dark.jpg | Windows OCR | 22/27 | — | 7 | 0 | 8/18 | 4/13 | 8 | 5 | 36 / 48 |
| 27-terminal-dark.jpg | 3× cap | 22/27 | — | 6 | 0 | 10/18 | 5/13 | 4 | 4 | 96 / 86 |
| 27-terminal-dark.jpg | Invert dark | 23/27 | — | 3 | 0 | 11/18 | 6/13 | 2 | 4 | 44 / 43 |
| 27-terminal-dark.jpg | Both | 24/27 | — | 4 | 0 | 11/18 | 6/13 | 3 | 4 | 126 / 72 |
| 27-terminal-dark.jpg | Tesseract | 23/27 | — | 0 | 0 | 16/18 | 11/13 | 0 | 0 | 602 / 610 |
| 27-terminal-dark.png | Windows OCR | 23/27 | — | 3 | 0 | 10/18 | 5/13 | 3 | 4 | 31 / 45 |
| 27-terminal-dark.png | 3× cap | 24/27 | — | 4 | 0 | 11/18 | 6/13 | 2 | 4 | 69 / 72 |
| 27-terminal-dark.png | Invert dark | 23/27 | — | 5 | 0 | 10/18 | 5/13 | 4 | 4 | 36 / 46 |
| 27-terminal-dark.png | Both | 24/27 | — | 4 | 0 | 11/18 | 6/13 | 2 | 4 | 124 / 81 |
| 27-terminal-dark.png | Tesseract | 25/27 | — | 2 | 0 | 16/18 | 11/13 | 2 | 0 | 616 / 563 |
| 28-files-light.jpg | Windows OCR | 26/31 | — | 1 | 0 | 7/13 | 3/9 | 6 | 11 | 32 / 50 |
| 28-files-light.jpg | 3× cap | 29/31 | — | 2 | 0 | 7/13 | 3/9 | 6 | 11 | 97 / 60 |
| 28-files-light.jpg | Invert dark | 26/31 | — | 1 | 0 | 7/13 | 3/9 | 6 | 11 | 36 / 37 |
| 28-files-light.jpg | Both | 29/31 | — | 2 | 0 | 7/13 | 3/9 | 6 | 11 | 124 / 76 |
| 28-files-light.jpg | Tesseract | 26/31 | — | 1 | 0 | 8/13 | 4/9 | 5 | 3 | 467 / 624 |
| 28-files-light.png | Windows OCR | 25/31 | — | 2 | 0 | 7/13 | 3/9 | 6 | 11 | 28 / 47 |
| 28-files-light.png | 3× cap | 28/31 | — | 3 | 0 | 7/13 | 3/9 | 6 | 10 | 84 / 65 |
| 28-files-light.png | Invert dark | 25/31 | — | 2 | 0 | 7/13 | 3/9 | 6 | 11 | 34 / 43 |
| 28-files-light.png | Both | 28/31 | — | 3 | 0 | 7/13 | 3/9 | 6 | 10 | 95 / 68 |
| 28-files-light.png | Tesseract | 25/31 | — | 2 | 0 | 8/13 | 4/9 | 5 | 2 | 589 / 627 |
| 29-recognition-area.png | Windows OCR | 6/6 | — | 0 | 0 | 6/6 | 2/2 | 0 | 0 | 13 / 16 |
| 29-recognition-area.png | 3× cap | 6/6 | — | 0 | 0 | 6/6 | 2/2 | 0 | 0 | 42 / 34 |
| 29-recognition-area.png | Invert dark | 6/6 | — | 0 | 0 | 6/6 | 2/2 | 0 | 0 | 13 / 14 |
| 29-recognition-area.png | Both | 6/6 | — | 0 | 0 | 6/6 | 2/2 | 0 | 0 | 61 / 25 |
| 29-recognition-area.png | Tesseract | 5/6 | — | 0 | 0 | 5/6 | 1/2 | 0 | 0 | 89 / 123 |
| 30-crop.png | Windows OCR | 7/8 | — | 1 | 0 | 3/4 | 1/2 | 1 | 0 | 13 / 17 |
| 30-crop.png | 3× cap | 7/8 | — | 1 | 0 | 3/4 | 1/2 | 1 | 0 | 30 / 26 |
| 30-crop.png | Invert dark | 7/8 | — | 1 | 0 | 3/4 | 1/2 | 1 | 0 | 14 / 19 |
| 30-crop.png | Both | 7/8 | — | 1 | 0 | 3/4 | 1/2 | 1 | 0 | 29 / 28 |
| 30-crop.png | Tesseract | 5/8 | — | 0 | 0 | 3/4 | 1/2 | 0 | 0 | 99 / 145 |
| 31-pixelation.png | Windows OCR | 6/6 | — | 0 | 0 | 6/6 | 1/1 | 0 | 0 | 16 / 28 |
| 31-pixelation.png | 3× cap | 6/6 | — | 0 | 0 | 6/6 | 1/1 | 0 | 0 | 53 / 51 |
| 31-pixelation.png | Invert dark | 6/6 | — | 0 | 0 | 6/6 | 1/1 | 0 | 0 | 19 / 25 |
| 31-pixelation.png | Both | 6/6 | — | 0 | 0 | 6/6 | 1/1 | 0 | 0 | 81 / 47 |
| 31-pixelation.png | Tesseract | 6/6 | — | 0 | 0 | 6/6 | 1/1 | 0 | 0 | 100 / 137 |
