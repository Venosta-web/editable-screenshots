# 23. Use independent copies for local Screenshot edits

Date: 2026-12-16

## Status

Accepted

## Context

A guide shows the same network settings twice, and a second note uses that Screenshot as a reference.
Saving over the shared file changes all three embeds. An author updating the guide may only want to
change the second illustration.

## Decision

Show the affected notes and offer the distinct Edit scopes available for an edit or Replacement.

| Edit scope | Result in this example |
| --- | --- |
| This occurrence | Create a Screenshot copy and point only the second illustration at it. |
| This note | Create one Screenshot copy and point both illustrations in the guide at it. |
| Everywhere | Update the shared Screenshot. All three embeds show the change. |

Preserve the display size of each embed where possible. Skip the question when the outcome is the same.
Independent copies and [Frames made from Note images](0018-frames-remember-the-fingerprint-of-their-note-image.md)
retain their own contents.

## Consequences

Each variant remains readable as an ordinary image without the plugin. Local edits consume additional
storage and later edits to the shared file do not propagate to the copy. A Redaction applied to a copy
leaves the shared file unchanged. After a split, each distinct Screenshot in the note has its own
[Image text section](0008-store-recognized-text-beneath-each-embed.md) when indexed.
