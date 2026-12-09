# 11. Read text with Windows' built-in OCR, and fall back to Tesseract

Date: 2026-12-09

## Status

Accepted. Amends [ADR 0006](0006-bundle-a-wasm-ocr-engine.md) (Tesseract is no longer the only engine) and
[ADR 0009](0009-publish-language-data-in-a-release-of-its-own.md) (`main.js` may now require `child_process`).

## Context

Recognized text was poor on real Screenshots: full-screen captures with small interface text over a photo, saved as
lossy WebP. We measured with `scripts/ocr-benchmark.mjs` on 15 self-made Screenshots and on a real Screenshot from
the team vault (a 2000 × 809 browser window with a small sign-in dialog over a photo of a building at night).

| Engine and preparation | Real Screenshot | Self-made: recall / garbage | Time |
|---|---|---|---|
| Tesseract, as before (one block of text, every word kept) | 1 of 6 phrases | 79.7 % / 6.2 % | 1× |
| Tesseract, automatic layout, words under 40 % confidence left out | 1 of 6 | 87.0 % / 2.9 % | 1× |
| Tesseract, as above plus 500 px tiles | 2 of 6 | 94.2 % / 6.7 % | about 5× |
| Windows OCR, scaled up 2× | 3 of 6 | 92.8 % / 4.4 % | about 1× |

Tesseract's API reads a single block of text unless told otherwise, which is what the plugin did before. Tuning
Tesseract further did not help: masking photo areas fails once lossy compression smooths the photo, a
different thresholding hurt, and sparse-text layout added garbage. Windows ships an OCR engine
(`Windows.Media.Ocr`) with every Windows 10 and 11 installation, reachable without installing anything.

## Decision

On Windows, the plugin reads text with Windows OCR. It sends each Screenshot, scaled up 2×, to a Windows PowerShell
process that it starts with `child_process` and keeps running while indexing. The process gets the image on standard
input and never touches the vault. The plugin picks the installed Windows OCR language that matches the second
language it reads (for example German), else English, else the languages of the Windows user profile.

Tesseract stays as the fallback: on macOS and Linux, and on Windows when PowerShell can't start or no Windows OCR
language is installed. Language data is downloaded only when Tesseract is needed. Tesseract now lays out the page
automatically and leaves out words under 40 % confidence (ADR 0010).

The production build allows `child_process` in `main.js` and still fails on any other Node module.

## Considered options

- **Keep tuning Tesseract** (tiles, more upscaling, photo masking). The best variant reached 2 of 6 phrases on the
  real Screenshot at five times the time. Rejected.
- **macOS Vision as well.** It needs a compiled helper or a Shortcut, which a plugin can't ship. Left for later; macOS
  keeps Tesseract.
- **Write the image to a temporary file for PowerShell.** It would bring back filesystem access that ADR 0009 removed
  from `main.js`. Rejected in favour of standard input.

## Consequences

- Obsidian's review will report process execution. The README discloses that the plugin starts Windows PowerShell
  for OCR, and that no image leaves the device.
- Windows OCR reports no confidence, so the confidence filter of ADR 0010 applies only to Tesseract.
- Text read on Windows can differ from text read on another Indexing device. Both carry the same recognition version.
- CI runs on Linux and can only check the Tesseract path. The Windows path is measured with
  `node scripts/ocr-benchmark.mjs --engine windows`.
