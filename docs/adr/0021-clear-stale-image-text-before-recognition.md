# 21. Clear stale Image text before recognition

Date: 2026-12-16

## Status

Accepted

## Context

If a Screenshot once showed an employee's email address, keeping the previous Image text section when
OCR fails can leave the address searchable after Redaction. A collapsed section still contains plain text.

## Decision

As soon as a change to the Screenshot invalidates its Recognized text, clear the stale text and mark it
as Pending recognition before attempting OCR. A failed read leaves it pending. Preserve the minimum
Recognition version and check for a newer result before writing, as in
[ADR 10](0010-refresh-recognized-text-from-a-newer-recognition-only-on-request.md).

Only the plugin's [Image text section](0008-store-recognized-text-beneath-each-embed.md) is affected.
Leave author-written text and [Inserted Markdown](0019-leave-inserted-markdown-under-author-control.md) alone.

## Consequences

Search can temporarily miss a Screenshot until recognition succeeds. An OCR engine upgrade alone does
not invalidate text from an unchanged Screenshot. The existing on-request refresh policy still applies.
