# 30. Limit portable exports to the selected folder

Date: 2026-12-17

## Status

Proposed

## Context

A guide needs to work offline after it leaves the vault. Copying an attachment directory could
disclose Originals, earlier versions, editing data or unrelated screenshots. Sending the source
note could also disclose text the indexer read from a screenshot.

## Decision

Plan a single Markdown file and an explicit list of finished images from the active note.
Resolve embeds in the source note's context. Reuse each resolved attachment once and assign
distinct portable filenames. Remove generated Image text and pending recognition records.
Show missing and excluded attachments before the author chooses a destination.

Use the desktop File System Access API for the folder the author selects. Keep the handle only
for this export. Read source files through Obsidian and retain the runtime dependency restriction
in [ADR 9](0009-publish-language-data-in-a-release-of-its-own.md).

## Consequences

Create a fresh folder on every run. Write the Markdown last so its local image links have targets.
If the author cancels or a write fails, remove only entries created for this run. Report incomplete
cleanup if another file or a change in permissions prevents it.

Export requires a window that supports the directory picker. The author still needs to review
the finished images and authored text, including properties, comments and commands, before sharing.
