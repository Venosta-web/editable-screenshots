# 10. Refresh Recognized text from a newer recognition only on request

Date: 2026-12-09

## Status

Accepted

## Context

Recognized text was poor on typical Screenshots: full-screen captures with small interface text, dark themes and
photo backgrounds. Recognition is being improved, but an Image text section is read again only when its Fingerprint
or languages change. Without more, every section written so far would keep its poor text for good.

Recognized text exists so Search can find a Screenshot. A wrong word pollutes Search and the note, while a missing
word only costs one search term.

## Decision

Each Image text section records the version of the plugin's recognition that read it, in its hidden comment beside
the Fingerprint and languages. A section without one counts as version 1. A section from an older version is out of
date, just like one whose Fingerprint no longer matches.

Out-of-date sections are refreshed only when the user runs **Index embedded images**. That command already says how
many notes will change before it writes anything. After an update that raises the version, the plugin shows a notice
that better recognition is available and points to the command. It never rewrites the sections in the background.

Recognition leaves out words that OCR reads with low confidence.

## Considered options

- **Refresh silently in the background after an update.** Every Embedding note in the Indexed folders would change at
  once on the Indexing device, arriving as an unexpected burst of synced edits and Git diffs. Rejected.
- **Don't version sections, and let only new or edited Screenshots benefit.** The text users already have, which is
  the text that prompted this work, would never improve. Rejected.
- **Keep every word OCR returns.** It's closer to a transcription, but garbage from browser tab strips and photo
  backgrounds ends up in Search. Rejected.

## Consequences

- Raise the version whenever a change to recognition should replace existing text. Don't raise it for changes that
  don't affect the text.
- The hidden comment gains a field. Older plugin versions must still read sections that carry it.
- Some real words go missing from Recognized text. Don't "fix" this by keeping low-confidence words without
  revisiting this decision; tune the threshold against the OCR benchmark instead.
