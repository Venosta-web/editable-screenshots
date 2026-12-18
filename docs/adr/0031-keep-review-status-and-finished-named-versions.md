# 31. Keep review status and finished Named versions with the Screenshot

Date: 2026-12-18

## Status

Proposed

## Context

Review dates and outdated flags belong to a shared Screenshot, including one that has never been
edited. Authors may want to keep a particular capture before replacing it. Automatic history
would retain sensitive images without the author's knowledge. A later Redaction can cover a field
at a different location in each capture.

## Decision

Use `<filename>.versions/details.json` in the configured Originals folder. Include the extension
in the folder name. Keep a format number, a revision for stale write detection, a Fingerprint for
rename pairing, the optional calendar date and flag, and a list of Named versions. Reuse the
Screenshot's rename and deletion handling. Leave records with their owner when copying a file.

On explicit request, save the finished attachment's bytes as `<id>.bin` and record a generated
identifier, display name, Fingerprint and review flag. Never copy editable Originals, OCR records
or marks files into a version. Verify the bytes before preview or retrieval. Keep historical files
out of automatic recognition and [portable exports](0030-limit-portable-exports-to-the-selected-folder.md).

Before writing a changed Redaction or a replacement with Redactions, flag earlier versions for
review. Leave their pixels alone. Allow preview but require a separate check of each flagged version
before creating a new attachment or comparison from it. If the reviewer finds sensitive content,
record `sensitive: true` alongside `needsReview: true`. Keep reuse blocked if either flag is set.
A subsequent explicit safe review clears both. This records a decision about reuse. Anyone with
vault access can still read the stored image.

## Consequences

Review dates and outdated flags are independent manual choices. A version retains its rendered
appearance, including any permanent Redactions, but its marks cannot be edited individually.
Retrieval creates an ordinary attachment and never rolls back the current image. A failed save can
leave earlier versions flagged as a precaution. Vault readers can still access these files directly.
Redacting one attachment cannot remove information from other copies, backups or past exports.
