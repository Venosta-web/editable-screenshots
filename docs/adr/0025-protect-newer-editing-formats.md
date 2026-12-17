# 25. Protect newer editing formats before adding new marks

Date: 2026-12-16

## Status

Accepted

## Context

Version 0.7.4 salvages the marks it understands from a damaged record. It treats unfamiliar marks in a
newer record the same way. Saving the result on a second device can silently discard work, including
marks on individual Frames. Batch updates to Originals can also rewrite these records.

## Decision

Version the Editing format for stills and sequences. Keep existing records readable. When the editor
cannot understand a newer record, show the finished image, explain which update is needed when known,
and protect the affected files from edits and batch rewrites. A sequence with an unsupported Frame
needs protection as a whole.

Ship these checks before writing new types of marks. Keep Redaction permanent in the stored pixels
of each affected Original, independently of any client's ability to interpret the marks.

## Consequences

Authors can still read a guide without upgrading. A newer edit may have to wait for an editor update.
Clients already installed without the check cannot enforce it. Tell teams to update every device used
for editing before using new marks. Test older releases on disposable copies.
