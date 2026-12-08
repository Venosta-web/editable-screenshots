# 1. Require Obsidian 1.13 for declarative settings

Date: 2026-12-08

## Status

Accepted

## Context

Obsidian 1.13 added `PluginSettingTab.getSettingDefinitions()` and deprecated `display()`. Only settings declared
through `getSettingDefinitions()` appear in Obsidian's settings search. The community scorecard flagged both the
missing definitions and the deprecated `display()`.

Version 0.1.0 declared `minAppVersion: 1.9.0`. Keeping 1.9 to 1.12 supported would mean maintaining `display()`
next to the definitions: two renderings of the same tab, and the deprecation warning stays.

## Decision

Raise `minAppVersion` to 1.13.0 in 0.2.0 and describe the settings tab only through `getSettingDefinitions()`.
Toggles are `control` rows; the Originals folder (text field plus Apply, which may move files), the colours (picker
plus reset) and the editor shortcuts are `render` rows.

## Consequences

- Every setting and every editor shortcut is findable in Obsidian's settings search.
- One way of drawing the tab, no fallback to keep in step.
- Users on Obsidian 1.9 to 1.12 stay on 0.1.0 (`versions.json` maps it to 1.9.0). The plugin was a day old with
  three installations when this was decided, and it is desktop-only, so no mobile store delay holds users back.
- Lowering the floor again later would mean bringing back `display()`.
