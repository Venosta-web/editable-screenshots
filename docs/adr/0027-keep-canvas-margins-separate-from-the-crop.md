# 27. Keep Canvas margins separate from the Crop

Date: 2026-12-17

## Status

Proposed

## Context

An author can add space for an arrow beside a cropped control. That space may occupy the
same coordinates as hidden pixels or a hidden Step marker. Extending the Crop would reveal both.

## Decision

Store four pixel distances and a solid colour or transparent fill on the still or individual
Frame. Keep all coordinates relative to the Original. A mark placed in a margin can have
negative coordinates. Record that placement explicitly so adding space never reveals a mark
hidden by the Crop. Continue to size marks using the Crop width.

The renderer clips the capture and pixel edits to the Crop. Redactions and Secure pixelation
still apply to the full Original. For a sequence, centre each extended Canvas in the common
WebP and offset Text recognition areas by both the margins and that placement.

## Consequences

Records with margins or margin placements require Editing format 4, including the whole
sequence if a single Frame needs it ([ADR 25](0025-protect-newer-editing-formats.md)).
Other records keep their previous formats. Check transparency against the output format
before saving, since adding or deleting a Frame can change the output from JPEG to WebP or back.
