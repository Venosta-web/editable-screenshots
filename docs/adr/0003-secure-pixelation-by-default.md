# 3. Secure pixelation by default for new installs

Date: 2026-12-08

## Status

Accepted

## Context

Up to 0.3.1, pixelation only coarsened the Screenshot, and the Original kept the clear pixels. Originals are
ordinary vault files, so Git, Obsidian Sync, backups and copies carry the hidden data along. In practice, an
Original showing a secret key ended up in a vault's Git history. The OneNote add-in deliberately keeps pixelation
reversible.

## Decision

A vault-wide setting chooses between Reversible pixelation (clear pixels kept in the Original) and Secure
pixelation (pixelation burned into the Original too). New installs default to Secure. Existing installs keep
Reversible, so nobody's behaviour changes silently. Switching to Secure offers to burn in the pixelation of
existing Originals, showing how many are affected.

## Consequences

- With Secure pixelation, a pixelation can still be moved, but the area it covered stays coarse. Undoing it means
  taking the screenshot again.
- This differs on purpose from the OneNote add-in. Don't "align" the two without revisiting this decision.
- Burning in existing Originals cannot be undone.
