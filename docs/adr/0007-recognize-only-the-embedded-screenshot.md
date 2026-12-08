# 7. Recognize text only in the embedded Screenshot, never in Originals

Date: 2026-12-08

## Status

Accepted

## Context

With Reversible pixelation, the Original still shows what a pixelation hides in the Screenshot (see ADR 3). Recognized
text is written into the Embedding note in plain text. From there it reaches Git, sync, backups and every
search. OCR on an Original would therefore publish exactly the secrets the user chose to hide. The Original would
give cleaner text, because no marks cover it.

## Decision

OCR reads only the Screenshot as the note displays it, with its marks and crop drawn in. Files in the Originals
folder are never read, and no setting changes this.

## Consequences

- Highlights, arrows and step markers can make the text under them harder to recognize. We accept that.
- A pixelated secret stays hidden in the Recognized text with both Secure and Reversible pixelation.
- After the editor saves, the Screenshot's text is recognized again, because a crop or a new pixelation can change
  what the image shows.
- Don't "improve" recognition by reading the Original without revisiting this decision.
