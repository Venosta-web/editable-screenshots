# 32. Keep Comparisons as static PNGs

Date: 2026-12-18

## Status

Proposed

## Context

A before-and-after guide needs to show both states at once on paper and in readers without the
plugin. Authors need to revisit the captions, crops and marks independently. Editing a Comparison
must preserve both inputs, including any concealment and crops already present in those images.

## Decision

Start with two finished still images. Allow checked [Named versions](0031-keep-review-status-and-finished-named-versions.md)
as explicit sources. Recheck both sources before creating the attachment. Render each view on a
separate canvas at native resolution, then compose one PNG with wrapped captions on a white page.
The editor and print preview use the same drawing functions.

Keep the ordinary Original and marks JSON paths. Pack the source images into one lossless PNG
after applying permanent Redactions and any Secure pixelation separately to each side. Choose
the smaller valid bounding rectangle of the two packing directions, preferring horizontal on
ties. This packing is independent of the visible layout.

Editing format 8 records both image sizes, captions, annotations, pixelation status, visible layout
and output offsets. The offsets locate Text areas without measuring captions again. Protect the
entire record when either side is unsupported, following [ADR 25](0025-protect-newer-editing-formats.md).

## Consequences

The normal attachment lifecycle handles renaming, copying, deletion and portable exports.
The Comparison remains editable if either source disappears. Its Original may contain pixels
outside the Comparison's Crops or under Reversible pixelation. Later Redactions on the sources
cannot remove pixels from independent copies. A Comparison used as another input supplies only
its finished PNG.
