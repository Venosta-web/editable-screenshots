# 19. Leave Inserted Markdown under author control

Date: 2026-12-16

## Status

Accepted

## Context

System administrators write setup guides and configuration references for themselves and their teams.
Two notes can use the same Screenshot for different purposes. One author might describe how to change
a setting while a colleague documents the value the team expects to see.

## Decision

When an author asks the editor to insert a caption, instructions or a code block, it becomes ordinary
Markdown in that note. Editing the Screenshot, renumbering Step markers or refreshing Recognized text
leaves the Inserted Markdown alone. The plugin continues to maintain the
[Image text section](0008-store-recognized-text-beneath-each-embed.md) for search.

New authoring features must keep the instructions understandable from the Markdown and ordinary images
on their own, including in a static export. A reader can follow the guide without the plugin or playback
controls. This extends the portability principle behind [Screenshot sequences](0014-store-screenshot-sequences-as-animated-webp.md).

## Consequences

Authors can correct a command or add a site-specific warning without losing that edit on the next save.
They must check numbered instructions when the marks change. Automatic synchronization would require
tracking which lines belong to which marks and resolving edits made by teammates or external tools.
