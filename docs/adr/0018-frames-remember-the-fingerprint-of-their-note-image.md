# 18. Frames remember the Fingerprint of their Note image

Date: 2026-12-10

## Status

Accepted

## Context

Add Frame offers the Note images embedded in the same note as the Screenshot sequence. A Note image that is already
a Frame should be shown but not offered again. A Frame keeps copied pixels, not a link to the image it came from, so
the plugin can't tell which Note images are already in the sequence.

## Decision

A Frame made from a Note image records that image's Fingerprint at the moment it was added, in `sequence.json`. A
Note image is already in the sequence while its current Fingerprint matches the one recorded on any Frame in the
editor, saved or not. A duplicated Frame inherits the record. Frames from the clipboard, and Frames made before this
change, record nothing.

## Considered options

- **Remember only during the editor session.** It needs no new data, but reopening the editor forgets every match.
  Rejected.
- **Compare pixels with every Frame's Original.** It needs no new data, but it is slow and fails once a Frame is
  cropped or pixelated. Rejected.
- **Record the Note image's path.** It breaks on renames, and it keeps blocking an image after the image is edited.
  Rejected.

## Consequences

- An edited Note image no longer matches, so it can be added again as a new Frame.
- An identical Screenshot copy of a Frame's Note image is also shown as already in the sequence.
- Deleting every Frame made from a Note image makes it selectable again.
- Sequences made before this change never block a Note image. Nothing is backfilled.
- `sequence.json` gains an optional field on each Frame. Older plugin versions ignore it.
