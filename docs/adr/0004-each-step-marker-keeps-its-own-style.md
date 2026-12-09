# 4. Each Step marker keeps its own Step style

Date: 2026-12-08

## Status

Accepted

## Context

Up to 0.3.1, Step markers had one fixed size, and their fill and ink colours were vault-wide settings applied
whenever a Screenshot was drawn. Changing a colour setting silently recoloured every Step marker of a Screenshot the
next time it was edited and saved. Users now want to choose a size and colours per Step marker, both when placing it
and afterwards.

## Decision

Every Step marker stores its own Step style (size and fill/ink colours) in the marks file. The settings, the
right-click menu on the Step marker tool button, and the "Use for new step markers" entry of a Step marker's menu only set the Default step style that
new Step markers get. Step markers saved before this change are given Medium and the current setting colours when
their Screenshot is opened, and keep that style from the next save on. We rejected storing only the values that
differ from the default, because a Step marker would then change with the setting until someone touched it, and that
is hard to explain.

## Consequences

- Changing the Default step style never recolours or resizes existing Step markers. That is on purpose, not a bug.
- If a colour setting changed after a Screenshot was last saved, opening it fixes its old Step markers in the new
  colour, not in the colour still drawn into the Screenshot. Earlier versions behaved the same way.
- Marks files written with a Step style cannot be fully read by older versions: they drop the extra fields and fall
  back to the settings.
- Highlights and arrows later adopted the same per-mark pattern in [ADR 0013](0013-highlights-and-arrows-keep-their-own-style.md).
