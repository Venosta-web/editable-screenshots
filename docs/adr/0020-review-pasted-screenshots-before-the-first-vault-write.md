# 20. Review pasted Screenshots before the first vault write

Date: 2026-12-16

## Status

Accepted

## Context

An administrator pastes a capture containing employee names into a shared guide. Saving the attachment
before opening the editor gives sync and indexing a chance to pick up the names before the author hides them.

## Decision

With **Open editor after pasting an image** enabled, keep a single supported image pasted into a note in
memory as a Draft screenshot. Save creates the attachment and embeds it. Discard leaves the note and vault
unchanged. Ordinary Obsidian paste stays unchanged when the option is off.

Redaction permanently replaces the selected pixels with solid black, white or a custom opaque colour
before writing either the Screenshot or its Original. This holds even in a vault that uses
[Reversible pixelation](0003-secure-pixelation-by-default.md). An author can reuse the previous Redactions
or apply a named Redaction preset. Both require visual confirmation on the new Screenshot before saving.

After saving, insert any [Markdown the author requested](0019-leave-inserted-markdown-under-author-control.md)
with the embed and leave the cursor below the inserted content, ready for the next instruction or paste.
Remember the previous tools and offer to reuse marks and the Crop.

## Consequences

A crash before Save can lose a draft. The first vault write can include the author's Redactions without
creating an earlier clear attachment. This cannot remove copies already in clipboard history, backups
or earlier versions of an existing file.
