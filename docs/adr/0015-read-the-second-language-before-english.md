# 15. Read the second language before English

Date: 2026-12-10

## Status

Accepted. Amends [ADR 0006](0006-bundle-a-wasm-ocr-engine.md) (the order in which Tesseract reads its languages).

## Context

Tesseract read English first and the second language after it. Read that way, words in German interface
Screenshots often lost their umlauts or got the wrong ones, such as "Geschatzter" for "Geschätzter" or
"Datentréager" for "Datenträger". Windows OCR already preferred the second language (ADR 0011).

We measured both orders with `npm run benchmark:ocr` on the quality fixtures, four of them German. With
`--second deu`, the English fixtures are read as a German user's device reads them.

| Order | German accented words | Word recall | English fixtures with German second |
| --- | ---: | ---: | ---: |
| English first | 20/26 | 94.1% (333/354) | 204/210 |
| Second language first | 23/26 | 95.8% (339/354) | 204/210 |

Every English fixture scored the same in both orders. The phrase benchmark found 27 of 29 phrases either way.

## Decision

Tesseract reads the second language first, then English, for every second language. The order lives in
`src/ocr/readingOrder.ts`, which the plugin, the benchmark and the recall test share. The Image text header records
the languages in that order, such as `deu+eng`.

The change raises the Recognition version to 3. Following ADR 0010, older sections are read again only when the user
runs **Index embedded images**. Background indexing treats two language lists that name the same languages as equal,
so a section whose header still says `eng+deu` isn't read again for its order alone.

## Consequences

- German Screenshots keep more of their umlauts, and English text reads as well as before.
- Only German was measured. Other second languages follow the same order, on the assumption that they lose their
  accented letters the same way. Add fixtures for them before changing their order on their own.
- Users who read English only also see their sections counted as outdated, though a new read gives them the same text.
