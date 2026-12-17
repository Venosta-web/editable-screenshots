# 26. Separate vault conventions from device preferences

Date: 2026-12-16

## Status

Accepted

## Context

Administrators sharing a guide want the same Redaction presets and templates. They may use different
keyboard layouts and screen sizes, and only one workstation may be set up to index the vault.

## Decision

Keep Annotation presets, Redaction presets, Documentation templates, default mark styles, the
pixelation policy and Indexed folders with the vault. Keep editor shortcut assignments, toolbar pins
and layout, panel visibility, recent tools and the choice to process OCR on the device local to it.
Preserve the vault's existing recognition rules, including Area-only recognition.

## Consequences

When vault settings sync, team conventions follow them without changing another author's workspace or
turning on indexing on another device. A shared default only affects newly placed marks, consistent
with [Step styles](0004-each-step-marker-keeps-its-own-style.md) and
[Line styles](0013-highlights-and-arrows-keep-their-own-style.md). A preset containing a Text label
can share its text with the team, so the editor should make its scope clear.
