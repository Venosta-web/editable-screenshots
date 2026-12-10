# 16. Leave out lines that are noise

Date: 2026-12-10

## Status

Accepted. Extends [ADR 0010](0010-refresh-recognized-text-from-a-newer-recognition-only-on-request.md) (words OCR
reads with low confidence are left out).

## Context

Recognized text kept every line Tesseract returned once its uncertain words were gone. On real Screenshots that
included what Tesseract reads from icons, checkboxes, avatars, logos and blurry areas, such as `[™)`, `©`,
`ms Mae Gn rr mt be soa vee`, and tree arrows read as `»` before every entry of a navigation tree. Such lines don't
help Search and make the Image text section hard to read.

Tesseract's own confidence for a line counts the words the word filter already left out, so a real line such as
`Tasten, Zeigergeschwindigkeit, Bildlauf` gets 40 when a stray `.` before it got 0. The confidence of the words a
line keeps tells noise from text better: on the benchmark, lines of real words average 80 or more, and lines read
from icons 57 to 62.

We measured with `npm run benchmark:ocr` on the quality fixtures.

| Recognition | Word recall | Accented | Junk lines |
| --- | ---: | ---: | ---: |
| Version 3 | 95.8% (339/354) | 23/26 | 3 |
| Version 4 | 95.8% (339/354) | 23/26 | 1 |

Read with `--second deu`, the numbers are the same. The phrase benchmark still finds 27 of 29 phrases. The junk line
left is `XT`, a misread `TXT` at 79 % confidence, which no rule that keeps short labels can tell from one.

## Decision

After the words under 40 % confidence are gone (ADR 0010), each line loses the words before its first word with a
letter or digit, such as `»`, `|` or `©`. Symbols after that word stay, such as `%` or `€`. A line is then left out
when:

- no word is left;
- its words average under 65 % confidence; or
- it has three words or more, more than half of its letters and digits stand in words of one or two, and its words
  average under 75 % confidence.

Short labels, numbers and sizes such as `UPN`, `OK`, `12 GB` or `36.36 TB` stay. The rules live in `textFromLines`
in `src/ocr/prepare.ts`, which the plugin, the benchmark and the recall test share. Windows OCR reports no
confidence, so only the symbol rule applies to its text (ADR 0011).

The change raises the Recognition version to 4. Following ADR 0010, older sections are read again only when the user
runs **Index embedded images**.

## Consequences

- Image text sections hold fewer lines of noise, and the benchmark finds the same words as before.
- A real line read with little confidence throughout, such as small text on a low-contrast background, is left out
  whole instead of only its weak words. A run of short real words read under 75 %, such as `Mo Di Mi Do Fr`, is
  left out too. Tune the thresholds against the benchmark rather than dropping the rules.
- A short junk line read with high confidence, such as `XT`, still gets through.
