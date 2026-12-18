# Checking the Windows OCR scale cap

**Keep the production 2× cap.** The unconditional 3× cap loses a searchable German word.
Selective scaling avoids that regression on the first device. The [#145](https://github.com/Venosta-web/editable-screenshots/issues/145)
decision still needs a second Windows device. Neither candidate changes how the plugin indexes
Screenshots, chooses a language or falls back to Tesseract.

## What changed in the German dialog

The [German dialog](../tests/fixtures/ocr/19-german-dialog.png) is 500 × 215 px. The Windows
recognizer selected `de-DE` for both sizes. All three focused reads at 1000 × 430 px returned
`Geräte` and `Übersicht`. All three at 1500 × 645 px returned `Gerate` and `O Übersicht`.
The first error loses an exact match and adds a wrong word. The second adds a stray letter.

Two independent controls isolated the errors in the native output before filtering.

1. A 50 × 27 px region starting at (302, 66), with no added margin, still read `Geräte` at
   2× and `Gerate` at 3×. At 3× every original gray value survived at the center of its
   corresponding 3 × 3 block. The Windows result depends on the interpolated pixels around
   the dots. In a crop starting at (304, 66), replacing only the small band around the dots
   with nearest-neighbor samples recovered the umlaut. Doubling the contrast against white
   in that band also recovered it. This isolates sensitivity to the rendered dots without
   assuming how the Windows recognizer classifies them.
2. Whitening just the checked box in memory removed the leading `O` at 3× and left `Gerate`
   unchanged. The box and label alone did not reproduce the extra letter. Page layout matters.

Using nearest-neighbor enlargement everywhere fixed the dialog but raised extra words on
the checklist from one to seven and junk lines from one to five. All controls used temporary
pixels. The checked-in images and transcriptions are unchanged.

## Scaling rule

The benchmark compares the current Windows settings, a blanket 3× cap, **Selective 3×** and
bundled Tesseract. The selective rule raises only `maxScale` and only when both conditions hold.

- The requested reading order is English alone. Every second-language setting retains the
  current preparation. In particular, a user with German selected keeps the same pixels
  even on an English Screenshot.
- The longer side of the visible input, including a Text recognition area's repeated edges,
  fits the existing 4000 px target at a full 3×. For example, a 1920 px window keeps its
  3840 px output. The blanket cap would resize it to 4000 px, a fractional scale that lost
  four words on the dense dark window.

The decision uses only the requested languages and input dimensions. It never consults a
filename, transcription, OCR output or pixels outside the area. This is a conservative
experiment. The benchmark provides no evidence of improved recognition for multilingual
users, whose input is unchanged.

## Device 1

Measured on 18 December 2026 on Windows 11 Pro 26H2 build 10.0.26300.10253, x64, Intel
Core i7-1185G7, Node v26.14.0. The plugin and fixtures are from
`07ad8b06f5a6acfdf1463697ce966e928bd0cd0f` (0.7.4, Recognition version 7), with the benchmark
scripts accompanying this report. Native reads used the installed `de-DE` and `en-US`
recognizers. Bundled Tesseract.js 7.0.0 used `deu+eng` and `eng` with verified
`language-data-4.0.0-best-int`.

The selective rule passed the quality and timing checks **on this device**. Both orders
gave identical scores per Screenshot and path. The dialog returned all 15 words, including
10 accented words, with zero extras. The dense dark window kept 251/257 words and one extra.
The blanket cap returned 14/15 words, 9/10 accented and two extras on the dialog and 247/257
words with two extras on the dense dark window.

| Metric | Windows OCR | 3× cap | Selective 3× | Tesseract |
| --- | ---: | ---: | ---: | ---: |
| Search phrases | 29/29 | 29/29 | 29/29 | 29/29 |
| Exact words | 1334/1404 | 1343/1404 | 1342/1404 | 1368/1404 |
| Accented | 60/62 | 59/62 | 60/62 | 62/62 |
| Extra words | 35 | 34 | 35 | 15 |
| Junk lines | 4 | 2 | 2 | 0 |
| Exact terms | 124/156 | 128/156 | 127/156 | 140/156 |
| Identifiers | 19/49 | 21/49 | 21/49 | 33/49 |
| Wrong terms | 25 | 19 | 20 | 12 |
| Extra terms | 31 | 29 | 29 | 5 |
| Mean read time (ms) | 5827 | 8888 | 6938 | 33953 |

Six of the eight additional words came from the two file lists. They still matched only
three of nine strict identifiers each, and each gained an extra word. The two identifier
gains came from the terminal PNG and JPEG, one each. The terminal PNG added an extra word
and the JPEG lost one. The marked form and the dark window with a light dialog each lost
one extra word and one junk line. Tesseract matched 26 more words and 12 more identifiers
than the selective rule, with 20 fewer extra words, at about 4.9× its read time.

No excluded terms appeared in 72 timed reads across the Text recognition area, Crop and
Pixelation fixtures (three fixtures × four paths × six reads). The offline benchmark only
passes visible, in-scope pixels to preparation. It fails a path if a single read exposes
an excluded term.

### Timing variability

The forward order was current Windows OCR, blanket 3×, selective 3× and Tesseract within
each language group. The reverse order flipped the paths. Each number below sums the same
read index across all 26 Screenshots in milliseconds. Startup and warm-up are separate.
Each order's ratio uses that order's Windows baseline. The combined ratio divides sums
over all six reads, giving each read equal weight.

| Path | Forward reads (ms) | Reverse reads (ms) | Forward ratio | Reverse ratio | Six-read ratio |
| --- | ---: | ---: | ---: | ---: | ---: |
| Windows OCR | 7342 / 7378 / 6552 | 4605 / 4683 / 4402 | 1.000× | 1.000× | 1.000× |
| 3× cap | 10625 / 10709 / 10638 | 7336 / 7104 / 6914 | 1.503× | 1.560× | 1.525× |
| Selective 3× | 7845 / 7788 / 8306 | 5922 / 6060 / 5705 | 1.125× | 1.292× | 1.191× |
| Tesseract | 36870 / 36026 / 36713 | 30570 / 32490 / 31046 | 5.153× | 6.874× | 5.827× |

Neither native candidate exceeded 2× in these orders. The earlier [2.02× forward result](ocr-windows-candidates.md#timing-and-decision)
was sensitive to timing on both sides. Reversing the paths then changed the baseline from
3776 to 4504 ms and the blanket cap from 7623 to 6850 ms. The two 1600 px English windows
(`04-terminal` and `02-settings-dark`) together accounted for 980 ms of the forward gap
and 356 ms of the reverse gap. The selective rule leaves both at their baseline size.

A separate probe alternated the two caps over four reads per cap after one warm-up per
engine, timing preparation, PNG encoding and the remaining Windows round trip separately.
For `04-terminal`, going from 3200 × 1800 to 4000 × 2250 raised the respective means from
171/117/139 ms to 250/197/226 ms. For `24-dark-light-dialog`, going from 2560 × 1440 to
3840 × 2160 increased the pixel count 2.25× and the mean total from 235 to 468 ms.
The larger images cost time in all three stages. The measurements do not establish why
the earlier device timings varied between orders, or guarantee a per-image limit.

## What to check on a second device

Use another Windows machine with German and English OCR. Record the processor, Windows build,
plugin revision and selected languages alongside both reports. Apply the criteria to each
device separately. A gain on one machine cannot offset a regression on another.

- Require all expected words and accents in the German dialog with no extras. Compare
  `22-dense-dark-window.png` against current Windows OCR on the same machine.
- Check that exact word matches increase, extra words, wrong terms and junk lines do not
  increase overall, and excluded text never appears. Report identifiers, accented words
  and Search phrases separately.
- Divide the total time for the six candidate reads by the total time for the six native
  baseline reads. Require at most 2× and investigate either order separately if it exceeds
  2×. A missing language or failed run leaves the decision open.

## How to repeat the measurement

Use the [two scale-cap commands](../CONTRIBUTING.md#check-the-3-windows-scale-cap) with the
same revision and locked dependencies on each device. The [original comparison](ocr-windows-candidates.md)
describes the 26 synthetic Screenshots, scoring, warm-up and timed work. Both orders run three
timed reads per path and Screenshot. Each report includes individual reads and their means.
The first timed read supplies the scores. Every read checks for excluded text.

To isolate the dialog, run `npm test -- --dir tests ocrComparison.test.ts` on Windows with
German OCR installed. The native test checks the entire fixture transcription, including
accented words, and fails on extra words or junk lines. The scaling rule also has portable tests.
