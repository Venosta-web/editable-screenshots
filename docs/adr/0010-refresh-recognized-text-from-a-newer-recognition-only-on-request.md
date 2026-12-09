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

Each Image text section records the Recognition version that read it in hidden metadata beside the Fingerprint and
languages. A section without a Recognition version counts as version 1.

When an older Recognition version is the only reason a section is out of date, the plugin refreshes it only when the
user runs **Index embedded images**. The command previews how many notes will change. After an update that raises the
version, the plugin shows a notice that better recognition is available and points to the command.

An Indexing device whose recognition version is lower than a section's keeps that section when the Screenshot's
Fingerprint and Text areas still match, even if the device's languages differ. If either the Fingerprint or the
Text areas change, the device clears the stale Recognized text so Search stops exposing words hidden by a Crop or
Pixelation or excluded by a new Text area. This rule also applies to a
newer section that arrives through sync while recognition is running. Indexing must check the section again at the
point of writing.

The note then carries a hidden record of Pending recognition and the minimum Recognition version for the next
read. The Screenshot appears on its own. The pending state distinguishes it from a completed read that found zero
words. A device that meets the minimum counts the note in the preview for **Index embedded images** and fills in
the text when the user runs the command. A device below the minimum leaves Pending recognition in place. If
Obsidian reports a Screenshot rename, the pending record follows the new path. Removing the embed or running
**Remove image text from all notes** removes the pending record.

Recognition leaves out words that OCR reads with low confidence.

## Considered options

- **Refresh silently in the background after an update.** Every Embedding note in the Indexed folders would change at
  once on the Indexing device, arriving as an unexpected burst of synced edits and Git diffs. Rejected.
- **Don't version sections, and let only new or edited Screenshots benefit.** The text users already have, which is
  the text that prompted this work, would never improve. Rejected.
- **Restore text as soon as Pending recognition syncs to a compatible device.** A second background write would
  follow the first across synced devices. The indexing command gives the user control over when text returns.
- **Keep every word OCR returns.** It's closer to a transcription, but garbage from browser tab strips and photo
  backgrounds ends up in Search. Rejected.

## Consequences

- Raise the version whenever a change to recognition should replace existing text. Don't raise it for changes that
  don't affect the text.
- Sections written before recognition versioning remain readable as version 1. In a shared vault, every device
  that indexes needs a build with the downgrade guard. Devices running earlier builds can receive Image text
  through sync with indexing disabled.
- Some real words go missing from Recognized text. Don't "fix" this by keeping low-confidence words without
  revisiting this decision; tune the threshold against the OCR benchmark instead.
