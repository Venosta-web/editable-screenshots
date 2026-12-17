# 29. Share Spotlight dimming within a Frame

Date: 2026-12-17

## Status

Proposed

## Context

An author can draw several Spotlight areas around related controls and later move or remove
one of them. Dimming the image once per area would darken the background repeatedly and
could obscure another control. A single copied area also needs to carry its appearance.

## Decision

Store each bright rectangle in Original coordinates with the same integer dimming percentage
as the other Spotlight areas in its Frame. Require Editing format 7 for a still or sequence
containing Spotlight, following [ADR 25](0025-protect-newer-editing-formats.md). Protect
records with conflicting levels from edits.

When pasting or applying a preset, keep the destination Frame's level if it already has
Spotlight areas. Otherwise use the incoming level. Include areas hidden by the Crop when
changing the level so widening the Crop restores a consistent result.

## Consequences

Dim the part of the Crop outside the union of visible areas once, after Pixelation and
before drawing the foreground marks. If no area is visible, leave the image at its original
brightness. Keep margins, transparency and solid Redactions intact. Dimming leaves the
underlying information visible, so the editor directs authors to Redact for sensitive data.
