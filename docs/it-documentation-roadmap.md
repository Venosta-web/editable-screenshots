# IT documentation roadmap

This is the agreed implementation order for Editable Screenshots. The [workflow brief](it-documentation.md) describes the
intended experience for administrators. The [30 original drafts](it-documentation-issues.md) use local ES
numbers. The team split them into [37 GitHub issues](https://github.com/Venosta-web/editable-screenshots/issues?q=is%3Aissue%20created%3A2026-12-16%20sort%3Acreated-asc).
Use issues #78 through #114 for the current scope and dependencies. No release dates have been assigned.

| Order | Priority | What an administrator will be able to do | Issue drafts |
| --- | --- | --- | --- |
| 1 | Critical | Keep sensitive details out of new captures and stale search results | [ES-01–04](it-documentation-issues.md#1-protect-captures) |
| 2 | Very high | Update one illustration without changing other guides | [ES-05–09](it-documentation-issues.md#2-update-a-guide) |
| 3 | Very high | Annotate a series of screens consistently | [ES-10–17](it-documentation-issues.md#3-annotate-repeated-screens) |
| 4 | High | Write instructions and check extracted commands | [ES-18–21](it-documentation-issues.md#4-write-instructions) |
| 5 | High | Hand over a readable guide outside the vault | [ES-22–25](it-documentation-issues.md#5-hand-over-a-guide) |
| 6 | Medium | Review a collection and document changes over time | [ES-26–30](it-documentation-issues.md#6-maintain-a-collection) |

**First change** — Start with [ES-01](it-documentation-issues.md#es-01-clear-stale-image-text-before-starting-ocr).
In 0.7.4 the [indexer](../src/ocr/indexer.ts) keeps a previous section when OCR fails. Reproduce the
problem with a paused engine before changing the write order. This fix can ship without a format change.
ES-02 and ES-03 can proceed independently. Ship the compatibility checks before saving new mark types.

## 1. Protect captures and existing vaults

1. Clear stale Image text before recognition. Test a failed read and a newer result arriving through sync.
2. Detect unsupported editing data before changing a still, a sequence or a batch of Originals.
   Keep the finished image readable. Report skipped files and explain how to open them for editing.
3. Keep a Draft screenshot in memory until Save. On Discard, leave the vault and note unchanged.
4. Add opaque Redaction to stills and Frames. Check every write to the attachment and Original, including
   the area outside a Crop. Test both pixelation settings and a failed save followed by a retry.

**Release check** — Paste a test capture with a unique string into an indexed note. Cover the string
and save. Inspect the first bytes written, the reopened Original and the note. Repeat with a Frame.
In a second test, redact a previously indexed string and interrupt OCR. Search must lose the stale text
even though no new result arrived. Preserve the author's Markdown.

**Rollout** — Keep desktop support and target Obsidian 1.13 wherever practical. Version 0.7.4 skips
[unknown marks](../src/marks.ts) when reading stills and [Frames](../src/sequence.ts). Test an older
client against disposable copies. Update all editing devices to a release with the
[compatibility checks](adr/0025-protect-newer-editing-formats.md) before introducing new marks.
An older installation already in use cannot honour a check it lacks.

## 2. Update an existing guide

Show usage and support all three [edit scopes](adr/0023-use-independent-copies-for-local-screenshot-edits.md).
Add Replacement from clipboard, file and vault, then alignment, review of transferred Redactions and
keyboard navigation through a note. Include the current heading and surrounding instructions.

**Release check** — Embed one Screenshot twice at different widths and once in a second note.
Replace just the second occurrence. Verify both widths, the untouched links and the placement of Image
text sections. Repeat for the other scopes. A Frame copied earlier must stay unchanged.

## 3. Annotate repeated screens efficiently

Keep the large modal and add contextual actions, a grouped More menu, device-local toolbar pins and a
collapsible right panel. Verify the [settings split](adr/0026-separate-vault-conventions-from-device-preferences.md)
on two devices. Add multi-selection, copying, named presets and reuse of the previous Crop and Redactions. Follow with
step reordering and continuation, Text labels, extra Canvas space, Magnifiers and Spotlight. Introduce
keyboard access and contextual controls alongside each tool.

**Release check** — Reuse a layout after resizing a wizard. Confirm the new Redaction positions.
Redact or crop out a magnified field, reopen the saved image and verify that the enlarged detail cannot
show it. Verify that hiding step 5 leaves 4 and 6 visible.

## 4. Write instructions and reuse visible text

Add the collapsible Instructions panel, the four output formats, and the five actions for Extracted text.
Introduce Documentation templates once the individual insertion formats work. Make the main actions
available from the command palette.

**Release check** — With indexing off, extract and correct a command. Insert it in a code block.
Check keyboard focus, marker reordering, explicit numbering across gaps and insertion inside a list.
Enable indexing, refresh OCR and verify that the author's edits survive.

## 5. Hand over a guide

Build the Portable export folder first. Add the three sequence layouts, optional review and ZIP output.
Exercise the print layout using Obsidian's PDF export.

**Release check** — Open the copy away from the vault with the plugin disabled. Follow every image link.
Check every Frame in the print layout and inspect the ZIP contents for Originals, editing metadata,
Named versions and generated OCR sections. Verify that the source files are byte-for-byte unchanged.

## 6. Maintain a collection

Use the [1,500-Screenshot benchmark](vault-benchmark.md) to compare usage counts and editor performance.
Add the optional management sidebar, last review date and manual outdated flag. Add explicit Named
versions and static horizontal and vertical Comparisons. Review the handling of older sensitive content
before enabling Named versions.

**Release check** — Use at least 1,500 synthetic Screenshots with repeated embeds, missing files, archived notes and a
mixture of stills and sequences. Open and cancel a review. Check that browsing writes nothing, that
the editor stays usable and that one Screenshot embedded many times has accurate usage counts.
Export a Comparison and confirm that both independently annotated states are readable in print.

## Testing each change

| Area | Evidence to collect |
| --- | --- |
| File integrity | Use [in-memory storage](../tests/support/memoryStorage.ts), fail individual writes, retry and inspect a real rendered fixture. Verify both visible pixels and saved Originals. |
| Note edits and sync | Use [indexer tests](../tests/imageTextIndexer.test.ts) and [embed tests](../tests/embeds.test.ts). Change the source and note while the operation is paused. Compare unaffected Markdown exactly. |
| Desktop interaction | Use a disposable vault, English and German UI, keyboard-only navigation, a narrow window and a second device profile. Check ordinary editing with advanced panels closed. |
| Performance | Capture a baseline on the same machine before and after the change. Track interaction latency, peak memory, cancellation and repeated work separately from OCR. |
| Distribution | Open the exported guide without the source vault. Inspect the archive file list and review print output for a sequence and a Comparison. |

For code changes, follow the [repository checks](../CONTRIBUTING.md#before-you-open-a-pull-request)
with Node.js 22. Run `npm run lint`, `npm test`, `npm run benchmark:ocr:limits` and `npm run build`.
When recognition changes, compare `npm run benchmark:ocr` before and after. Keep the existing dense
OCR limits scoped to their benchmark processes. Use the collection measurements to assess the editor.

## Two cases to verify before release

These are recommended handling details for the issue drafts.

- **Previously indexed notes.** An archived note can retain generated text when it leaves an Indexed
  folder. Test it with indexing off as well. Limit cleanup to stale plugin-owned sections for the
  changed image, preserve authored text and leave new recognition subject to indexing settings. Report
  any sections that could not be cleared.
- **Earlier copies.** A new Redaction cannot establish what an older capture shows. Surface affected
  Named versions for explicit review. Check each separately before reuse. Keep independent copies,
  clipboard history, backups and previously distributed exports outside promises of retroactive removal.

## Later work and exclusions

Plan an optional editor tab after the core workflows. Reuse the modal's editing behaviour and keep
the modal as the default. Product-version tracking and scheduled reviews can be reconsidered later.

The six milestones defer cloud-based AI processing, automatic document generation from screenshots,
automatic recognition and tracking of interface elements, full desktop screen recording, real-time
collaborative editing, mobile editing, a proprietary document format and background monitoring of
applications for interface changes.
