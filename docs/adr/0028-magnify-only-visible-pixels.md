# 28. Magnify only visible pixels

Date: 2026-12-17

## Status

Proposed

## Context

A Magnifier can show a field in a margin. Copying that field when the mark is created would
leave a second copy of its contents after a Redaction, Pixelation or Crop. A preset could
also transfer sensitive information to a different Screenshot.

## Decision

Save only the source rectangle, destination position, zoom, border colour, connecting line
choice and explicit margin placement. Keep both positions in Original coordinates.
Require Editing format 6 for a still or sequence containing a Magnifier. Keep the existing
formats for other edits, following [ADR 25](0025-protect-newer-editing-formats.md).

For each paint with a visible Magnifier, build a layer at the resolution of the Crop.
Cover Redactions before pixelating so hidden pixels cannot contribute to neighbouring blocks.
Reapply solid fills after pixelation. Sample all enlargements from that layer before drawing
other annotations, and keep Redactions above all marks in the final image. Include in-progress
masks in the editor. Hide the insets while adjusting the Crop.

## Consequences

The editor, thumbnails, previews, stills and animated Frames use the same source pixels.
Parts outside the Crop stay blank until the Crop includes them again. A render with one or
more Magnifiers needs one additional canvas the size of the Crop. No sampled pixels are
retained between paints or included in editable marks or presets.
