# Writing and maintaining IT guides

This is the agreed design for future work on Editable Screenshots. The [roadmap](it-documentation-roadmap.md)
sets the delivery order and the [issue drafts](it-documentation-issues.md) give acceptance checks.
See the [README](../README.md) for what ships today.

The primary authors are system administrators working alone or in teams. The first two workflows are
step-by-step installation guides and configuration references. For example, an administrator documents
how to configure a network adapter. A colleague later uses the same screens to check a server's
settings. Both need to read the guide without the plugin, including in a static export.

## Open the editor

Keep the large modal as the default. For a quick edit, an author can draw an arrow and save without
opening a panel. Start with Select, Step, Arrow, Highlight, Text, Redact and Crop on the toolbar.
Group secondary tools under **More**, expose actions for the current selection and let authors pin
favourites. The right panel collapses to give the Canvas more room. Keep the Frame strip below the
image and show usage alongside the current tool hint. On smaller windows, keep access to Save,
Cancel and the complete tool list.

Prepare for an optional editor tab beside the note later. Reuse the same editing, undo and save
behaviour in both views. The dedicated tab can follow the six milestones.

### Team settings and personal preferences

| Scope | Choices |
| --- | --- |
| Vault | Annotation and Redaction presets, Documentation templates, default mark styles, pixelation policy and Indexed folders |
| Device | Editor shortcuts, toolbar layout and pins, visible panels, recently used tools and whether this device processes OCR for indexing |

A colleague can use the same preset on a laptop without inheriting the desktop's open panels or
enabling background OCR. Changes to defaults leave existing marks intact.

## Capture a page of the wizard

With automatic editing on paste enabled, review the capture before saving. Cover the account name with
a solid black, white or custom-colour Redaction. Save permanently replaces the covered pixels in the
Screenshot and its Original even when Pixelation is reversible. On successive pages, reuse the previous
Redactions or select a named preset. Confirm their positions on each new capture. Discarding a draft
leaves no attachment or embed. With automatic editing disabled, ordinary paste stays unchanged.

If a previously indexed Screenshot changes, clear invalid Recognized text before attempting OCR.
A failed read leaves Pending recognition. In particular, a hidden Image text section must not keep an
old account name searchable while OCR retries. Text that an author inserted into the guide remains
under their control.

Save can insert a caption or instructions and position the cursor below the new content. The author
can continue typing or paste the next page. Editing the Screenshot later leaves that prose alone.

## Explain a setting on a crowded screen

| Author's task | Editor behaviour |
| --- | --- |
| Enlarge a subnet mask | Draw a rectangular Magnifier. Adjust its zoom, position and border colour. Optionally connect it to the field with a line. |
| Explain the expected value | Use one Text tool with style presets for plain labels, warnings, shortcuts and code. Support backgrounds, optional connecting lines, multiple lines and monospace text. |
| Draw attention to several fields | Choose Spotlight areas and adjust how much the remaining image dims. Use Redaction for information that must disappear. |
| Keep explanations clear of the controls | Extend any side of the Canvas with a transparent or solid background. Place labels, Magnifiers and other marks in the extra space. |

If a Magnifier shows an account name and the author then redacts it or crops it away, the enlarged
detail must stop showing it too. Check the saved image as well as the editor preview.

## Continue the instructions

The first Screenshot shows steps 1–3. On the next, choose **Continue from previous screenshot** or
enter 4 as the Starting number. A new heading resets the suggestion. Within a Screenshot the author
can insert a step before or after a marker, change its number, or drag a step in the step list to reorder it.
The other steps renumber in order. Hiding a step with the Crop preserves its number.

## Write the guide alongside the image

Open the collapsible **Instructions** panel to add a caption and descriptions during or after
placement of Step markers. Move a marker in the step list and its description follows it. Keep
the panel closed for a quick edit. Inserting the result into the note is optional.

Choose a default format and override it for an individual insertion.

| Format | Example use |
| --- | --- |
| Numbered instructions | Guide someone through assigning a static address. |
| Checklist | Let an operator tick off the verification steps. |
| Configuration table | Record the step, setting and expected value for each field. |
| Caption only | Explain which environment the capture shows. |

When step 5 is cropped out, label the visible instructions explicitly, for example
`- **4.** Select the adapter` and `- **6.** Apply the changes`. A Markdown renderer can otherwise
renumber 6 to 5. Keep the author's instructions outside any generated Image text section.

For recurring procedures, offer named Documentation templates and built-in examples for installation,
configuration and troubleshooting. Let the author edit fields such as `{{title}}`, `{{screenshot}}`,
`{{instructions}}`, `{{expected_result}}`, `{{verification}}` and `{{recognized_text}}`. Preview the
expanded Markdown and insert it only at the author's request.

## Extract a command or error

Select a visible region with **Extract text** even when indexing is off. Review the result alongside
the selection and correct spacing, punctuation or ambiguous characters. Copy plain text, insert inline
code, insert a fenced code block with a language selector, insert a Markdown quote or use the result as
a Text label. The temporary selection leaves saved Text recognition areas alone.

## Work from the keyboard

Preserve existing shortcuts and offer configurable assignments for new tools. Register the main
workflows in Obsidian's command palette. Text fields keep their ordinary typing, clipboard and undo
behaviour. For example, pasting into a caption edits the caption without adding a Frame.

| Editor action | Suggested shortcut |
| --- | --- |
| Save and close | Ctrl/Cmd+S |
| Save and next Screenshot | Ctrl/Cmd+Enter |
| Toggle Instructions | Ctrl/Cmd+Shift+I |
| Extract text | Ctrl/Cmd+Shift+T |
| Duplicate selected marks | Ctrl/Cmd+D |
| Copy and paste selected marks | Ctrl/Cmd+C and Ctrl/Cmd+V |
| Select all marks | Ctrl/Cmd+A |
| Nudge selected marks | Arrow keys |

## Reuse a layout

Keep the last tools available. Let the author select multiple marks and copy and paste them together.
For recurring layouts, save a named Annotation preset and choose which elements to apply. A preset can
include a Crop, Arrows, Highlights, Step markers, Text labels, Magnifiers, Spotlight areas, Redactions
and Text recognition areas. Reused Redactions still require visual confirmation.

## Update a guide after an upgrade

The network wizard has changed. In **Review screenshots in this note**, work through the images in
document order with the current heading and nearby instructions visible. Move by keyboard with
**Previous** and **Next**, or choose **Replace**, **Edit**, **Skip** or **Save & Next**.

1. Check **Show usage** before editing a shared image. Choose **This occurrence**, **This note** or
   **Everywhere** when the results differ. The first two use independent copies. A Frame previously
   made from the Screenshot remains independent too.
2. Choose **Replace screenshot** and take the new capture from the clipboard, a file or the vault.
3. Preview the suggested placement of the old marks. Keep their pixel positions, scale them in
   proportion to the new image or use a translucent overlay of the old capture to align them manually.
4. Confirm transferred Redactions even if the resolution is unchanged. For example, an update may
   have moved the account name to the opposite corner of the same window.
5. Commit the Replacement only on explicit save. Preserve the filename, links and embed sizes where
   possible. Update only the selected embeds when a new file is needed for a local edit.

## Document a migration

An author can explicitly save a Named version such as “Before migration”. Replacing an image creates
no automatic history. Named versions must respect permanent Redactions.

To show the change in a handover, create a Comparison with editable captions and independent marks
on each side. Place two narrow dialogs side by side or stack two wide windows vertically. Save the
result as an ordinary static image so both states are visible in print.

## Review a collection

The optional **Screenshots** sidebar provides search and scopes for the current note, current folder
and entire vault. Each result shows a thumbnail, usage, status and relevant editing actions.

- Find missing Originals, Outside edits, unused Screenshots and Pending recognition.
- Review shared images, Reversible pixelation and older Screenshots. Age is a prompt to check the
  guide. Only an author marks a Screenshot outdated.
- Optionally record the last review date and an outdated flag. Product versions and recurring
  review schedules are deferred.

Opening the sidebar or viewing results never changes or deletes files. Load thumbnails as they come
into view and reuse information for unchanged Screenshots. Allow authors to cancel scans and exports.
Keep OCR and collection work separate from ordinary editing so a large vault remains usable.

## Hand over a guide

**Export documentation** creates a separate Markdown copy with standard relative image links and an
`images/` folder. Offer a folder or ZIP. Include the finished, annotated images and authored text.
Exclude Originals, editing metadata and Named versions. Omit generated Image text sections by default.
Leave the source guide and its attachments unchanged.

| Screenshot sequence output | When to use it |
| --- | --- |
| Preserve the animated WebP | A reader can play the sequence. |
| One still per Frame, in order | Default for print and PDF preparation through Obsidian. |
| One Contact sheet | A reader needs all the Frames in one static illustration. |

Offer a review before export. Show missing attachments, Reversible pixelation, Pending recognition and
outdated flags, and let the author inspect findings. Show which files and generated sections are
excluded. The review cannot certify a guide as free of sensitive information. For example, a command
copied into a code block can still contain a name that the author later redacted in the Screenshot.

## Related decisions

- [Authors control Inserted Markdown](adr/0019-leave-inserted-markdown-under-author-control.md)
- [Review before the first vault write](adr/0020-review-pasted-screenshots-before-the-first-vault-write.md)
- [Clear stale Image text before recognition](adr/0021-clear-stale-image-text-before-recognition.md)
- [Keep step numbering with the Screenshot](adr/0022-keep-step-numbering-with-the-screenshot.md)
- [Use independent copies for local Screenshot edits](adr/0023-use-independent-copies-for-local-screenshot-edits.md)
- [Keep on-demand text extraction separate from indexing](adr/0024-keep-on-demand-text-extraction-separate-from-indexing.md)
- [Protect newer editing formats](adr/0025-protect-newer-editing-formats.md)
- [Separate vault conventions from device preferences](adr/0026-separate-vault-conventions-from-device-preferences.md)
