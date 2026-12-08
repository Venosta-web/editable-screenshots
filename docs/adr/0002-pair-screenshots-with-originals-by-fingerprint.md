# 2. Pair Screenshots with their Originals by Fingerprint

Date: 2026-12-08

## Status

Accepted

## Context

A Screenshot finds its Original by path: same name, in the Originals folder beside it. Obsidian reports a rename
done outside the app (file manager, `git checkout`) as a delete plus a create. Up to 0.3.1 the delete removed the
Original, so the marks were lost and the renamed Screenshot opened as its own Original with its marks baked in.
Copies of a Screenshot had the same problem, and an Outside edit was silently overwritten on the next save.

## Decision

Keep pairing by path, and record a Fingerprint of the saved Screenshot in the marks JSON. An image without an
Original whose bytes match the Fingerprint of an Orphaned Original is paired with it again. When a Screenshot is
deleted, its Original waits a few seconds for such a match before it goes to the trash, following Obsidian's
"Deleted files" setting. The same Fingerprint recognises Screenshot copies and Outside edits.

## Considered options

- **An ID embedded in the image's metadata** (PNG text chunk, WebP XMP, JPEG comment), with Originals stored by
  ID. It survives any rename, but other tools strip metadata, every copy carries the same ID, and existing
  Originals would need migrating. Rejected.

## Consequences

- A rename or copy by a tool that keeps the bytes is recognised. A tool that re-encodes the image breaks the
  match, and the result counts as an Outside edit.
- JSON files written before 0.4 have no Fingerprint. They are trusted as matching and get one on their next save.
- The JSON is written last when saving, so a save that fails partway shows up as a Fingerprint mismatch instead of
  marks that disagree with the image.
