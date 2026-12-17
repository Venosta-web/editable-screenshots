# Suggested GitHub issues for IT documentation

These are local drafts. Each heading is a suggested issue title. The ES numbers identify dependencies
within this document. The [roadmap](it-documentation-roadmap.md) gives the agreed delivery order and
release checks. Each draft can be delivered in small pull requests.

## 1. Protect captures

### ES-01 Clear stale Image text before starting OCR

**Start here.** A redacted account name can remain searchable if OCR fails. Cover this first in
[the indexer tests](../tests/imageTextIndexer.test.ts), then change [the indexer](../src/ocr/indexer.ts).

- [ ] With an existing section, change the image or narrow its recognition areas. Pause the OCR engine
  and verify that the old words are already gone from the note. Include two notes using the same image.
- [ ] Interrupt the read. Keep Pending recognition and the minimum Recognition version. A compatible
  retry fills the section. A source excluded by Area-only recognition gets no section or pending entry.
- [ ] Change the Screenshot again or sync a newer result mid-read. The old job cannot overwrite it.
  Leave authored text and sections for unchanged images intact. An engine upgrade alone keeps the
  [existing refresh rules](adr/0010-refresh-recognized-text-from-a-newer-recognition-only-on-request.md).
- [ ] Include a previously indexed note moved outside Indexed folders. Check the
  [archived note case](it-documentation-roadmap.md#two-cases-to-verify-before-release) without
  starting OCR outside the chosen scope.

### ES-02 Protect unsupported still and sequence records from rewrites

**Can start independently.** Check [stills](../src/marks.ts), [sequences](../src/sequence.ts) and
[all paths that rewrite their records](../src/store/store.ts).

- [ ] Open legacy fixtures and verify their marks, Crop, colours and Text recognition areas survive.
  Distinguish a known, repairable record from a future format or unsupported mark.
- [ ] In a future-format fixture, include a familiar mark and an unfamiliar one. Repeat with the
  unfamiliar mark in Frame 2. Show the finished image and explain why editing is unavailable.
- [ ] Verify save, restore and batch pixelation cannot rewrite the protected records or Originals.
  Report skipped items. Publish upgrade guidance before emitting a new format.

### ES-03 Review a pasted capture before writing the attachment

**Can start independently.** Separate [note paste](../src/main.ts) from committing a saved Screenshot.

- [ ] With automatic editing enabled, a supported single-image paste opens a Draft screenshot.
  Inspect the write log through Discard. No file, folder, embed or indexing event was created.
- [ ] Save an unchanged draft. Create one attachment and one embed at the intended location, honour
  naming and attachment preferences, and return the cursor below it. A retry cannot duplicate the embed.
- [ ] Test a changed destination note, a failed write, ordinary paste with the setting off, and paste
  in an existing editor. The latter still adds a Frame when the Canvas has focus.

### ES-04 Permanently redact selected pixels in stills and Frames

**Depends on** ES-01, ES-02, ES-03. Cover [rendering](../src/render.ts) and both save paths in
[the store](../src/store/store.ts).

- [ ] Support solid black, white and custom opaque fills. Let the author correct a selection before
  saving. After save, removing or moving a mark cannot restore covered pixels from the Original.
- [ ] Inspect each image written during a draft save, including Frame Originals and failed-save retries.
  Test both pixelation settings, overlaps, widening a Crop and conversion back to one Frame.
- [ ] Use a synthetic pixel pattern to check coverage independently of OCR. Verify the covered data
  stays absent after reopening, restoring and viewing the finished image outside Obsidian.

## 2. Update a guide

### ES-05 Show every use of a Screenshot in notes

**Can start independently.** Extend [embed lookup](../src/embeds.ts) to distinguish occurrences.

- [ ] Show the note paths and counts for three embeds in two notes, including two on one line.
  Exclude ordinary links, code examples and independent Frames. Support wiki and Markdown embeds.
- [ ] Identify the selected occurrence from the pen, context menu and cursor. If a changed note
  makes the target ambiguous, ask for a fresh selection before editing a link.

### ES-06 Edit one occurrence, a note or the shared Screenshot

**Depends on** ES-02, ES-05. Apply [the three scopes](adr/0023-use-independent-copies-for-local-screenshot-edits.md).

- [ ] For one occurrence, change only that link. For one note, reuse one new copy within the note.
  For Everywhere, keep the shared file. Omit redundant choices and preserve embed widths.
- [ ] Verify independent Originals, marks, Frames and Text recognition areas on copies. Verify
  each Image text section follows the first remaining embed of its Screenshot.
- [ ] Cancel, simulate an interrupted copy and retry. Leave unrelated links and prose intact.
  Explain that redacting a copy leaves the shared image as it was.

### ES-07 Replace a Screenshot from clipboard, file or vault

**Depends on** ES-03, ES-04, ES-06.

- [ ] Preview each source in memory. Keep the existing capture and source file intact until explicit
  Save. Discard and invalid input leave the guide unchanged.
- [ ] Apply the chosen Edit scope and retain names, links and display sizes where possible. If the
  target changed while the editor was open, surface the conflict before overwriting it.

### ES-08 Align transferred marks and review Redactions

**Depends on** ES-07.

- [ ] Offer original pixel positions, proportional scaling and manual placement with a translucent
  overlay of the previous image. Suggest a starting placement and allow corrections.
- [ ] Transfer marks, Crop and Text recognition areas. Require visual confirmation of transferred
  Redactions, including when a field moved within a window of unchanged dimensions.
- [ ] Check a change in aspect ratio, an out-of-bounds area and a failed save. The overlay never
  appears in the finished image.

### ES-09 Review an entire note from the keyboard

**Depends on** ES-05, ES-06, ES-08.

- [ ] Follow document order, showing the heading, nearby instructions and current position.
  Support Previous, Next, Edit, Replace, Skip and Save & Next.
- [ ] Exercise a 20-image guide with repeated embeds. Skip writes nothing, unsaved edits get a
  prompt, and a failed save keeps the current item open. Release images no longer needed.

## 3. Annotate repeated screens

### ES-10 Keep the editor compact and separate device preferences

**Can start independently.** Extend the [modal](../src/editor.ts), [settings](../src/settings.ts)
and [keyboard handling](../src/keys.ts) while keeping [editing state](../src/editSession.ts) reusable.

- [ ] Leave everyday actions visible, group additional actions under More and allow pinning.
  Reach Save, Cancel, contextual controls and a collapsible right panel by keyboard in a narrow window.
- [ ] Verify [settings ownership](adr/0026-separate-vault-conventions-from-device-preferences.md)
  using two device profiles. Preserve existing choices on upgrade. Test configurable new shortcuts.
- [ ] With focus in a text field, typing, Enter, Delete, Undo and Paste act on that field.
  With focus on the Canvas, shortcuts continue to operate on the image. Verify command palette
  access and configurable hotkeys for each major workflow as it ships.

### ES-11 Select, copy and move multiple marks

**Depends on** ES-04, ES-10.

- [ ] Select several marks or all marks. Nudge, duplicate and copy them together. Paste on another
  Screenshot or Frame, preserving relative positions and styles. Undo a group operation in one step.
- [ ] Distinguish pasted marks from a clipboard image. Show any clipped items and require review
  before saving reused Redactions.

### ES-12 Reuse a Crop, the last Redactions or a named preset

**Depends on** ES-11.

- [ ] Apply a previous Crop or Redactions. Save named presets with selectable components, including
  Text recognition areas. Applying a subset leaves unrelated items alone.
- [ ] Confirm reused Redactions before saving. Share presets at vault scope and keep recent tools local.
  Test preset round trips for each mark type as it becomes available.

### ES-13 Continue and reorder numbered steps

**Depends on** ES-02, ES-05, ES-10.

- [ ] Set the Starting number or continue once from the previous Screenshot. Reset the suggestion at
  a heading. Retain continuous numbering across Frames. Never rewrite another Screenshot or prose.
- [ ] Insert before or after a marker, change its number or drag it in the step list. Preserve each
  style and the numbers of hidden steps. Check undo, redo and reopening.

### ES-14 Add space around a Screenshot

**Depends on** ES-02, ES-10.

- [ ] Extend any side with a solid or transparent background and place marks in the margin. Keep
  the Crop and the captured pixels aligned after repeated edits.
- [ ] Check stills, mixed-size Frames and reopened images. Where the output format cannot represent
  transparency, show the limitation before saving.

### ES-15 Add styled Text labels and callouts

**Depends on** ES-10, ES-12, ES-14.

- [ ] Support plain, warning, shortcut and code styles, multiple lines, backgrounds, monospace
  text and optional connecting lines through one Text tool.
- [ ] Verify a German multiline label in a margin, then duplicate it, undo, reopen and inspect a
  static image without the plugin. Include it in a reusable preset.

### ES-16 Magnify a visible rectangular detail

**Depends on** ES-04, ES-12, ES-14.

- [ ] Adjust zoom, placement, border colour and an optional connecting line. Recompute the enlarged
  detail when the visible source changes. Include it in selections and presets.
- [ ] Magnify a test value first, then redact, pixelate or crop it out. Check both the preview and
  the saved image, including a Magnifier in the margin. No hidden detail can reappear.

### ES-17 Spotlight one or more controls

**Depends on** ES-10, ES-12.

- [ ] Adjust surrounding darkness, add and remove lit areas, and verify overlapping areas, Crop
  changes, preset reuse and reopening. Keep Spotlight visibly distinct from Redaction in the UI.

## 4. Write instructions

### ES-18 Draft captions and step descriptions alongside the image

**Depends on** ES-10, ES-13.

- [ ] Keep the Instructions panel optional. Enter a description during placement or later. Verify
  that moving, reordering and undoing a step keeps its description attached to the right marker.
- [ ] Preview the caption and instructions. Saving a quick image edit with the panel closed leaves
  the author's existing text untouched.

### ES-19 Insert one of four Markdown formats

**Depends on** ES-03, ES-18. Check [Image text placement](../src/imageText.ts).

- [ ] Choose numbered instructions, a checklist, a configuration table or caption only. Remember a
  default and allow an override. Render steps 4 and 6 with their explicit numbers when 5 is hidden.
- [ ] Insert on request outside generated sections. Exercise lists, quotations, repeated embeds,
  table separators in values and a changed insertion point. Preserve surrounding content and place
  the cursor below the inserted material.
- [ ] Reindex and renumber after hand-editing the instructions. The author's changes survive both.

### ES-20 Review text from a temporary selection

**Depends on** ES-04, ES-15, ES-19. Use the existing [OCR engine](../src/ocr/engine.ts).

- [ ] Extract the selected visible pixels with indexing disabled. Leave persistent areas, notes,
  clipboard and indexing settings alone until the author chooses an action.
- [ ] Offer an editable preview, plain copy, inline code, fenced code with language selection,
  a Markdown quote and a Text label. Check punctuation, backticks, line breaks and German characters.
- [ ] Simulate a recognition failure and unavailable language data. A stale selection must never
  provide a result after the author changes the Crop or conceals the source.

### ES-21 Preview and insert reusable Documentation templates

**Depends on** ES-19, ES-20.

- [ ] Provide installation, configuration and troubleshooting examples. Save named templates at
  vault scope. Preview the title, Screenshot, instructions, expected result, verification and OCR fields.
- [ ] Check missing fields and punctuation in substituted values. Cancel writes nothing. One explicit
  insertion produces ordinary Markdown with no ongoing synchronization.

## 5. Hand over a guide

### ES-22 Export a self-contained Markdown guide with finished images

**Depends on** ES-06, ES-19.

- [ ] Create a separate folder and use relative Markdown links. Handle repeated embeds, duplicate
  basenames in different folders, spaces and Unicode. Report missing attachments.
- [ ] Include only intended output files. Exclude Originals, editing metadata and Named versions.
  Remove generated Image text and pending records by default. Preserve authored code and instructions.
- [ ] Open the copy outside the vault with the plugin disabled. Verify every included image link,
  leave the source unchanged and cancel without overwriting an existing export.

### ES-23 Export sequences for reading or printing

**Depends on** ES-22. Exercise [WebP handling](../src/webp.ts) with annotated sequences.

- [ ] Preserve the animated WebP, expand to one still per Frame, or create one Contact sheet.
  Default to individual stills for print. Keep order, step numbers, Crop and Redactions in every mode.
- [ ] Test mixed dimensions and the last Frame in Obsidian's PDF output. Report missing Frames
  instead of silently publishing only the first.

### ES-24 Review export findings before distribution

**Depends on** ES-01, ES-22, ES-23.

- [ ] Offer an optional review of missing files, Reversible pixelation, Pending recognition and
  outdated flags where available. Show affected items and exclusions. Allow returning to the guide.
- [ ] Explain the limits of the check. Test authored text containing an old value and a guide with
  no findings. Neither result should be presented as a guarantee of privacy.

### ES-25 Package the same export as a ZIP

**Depends on** ES-22, ES-23, ES-24.

- [ ] Build the ZIP from the same selected output as the folder. Compare extracted paths and file
  contents with the equivalent folder export. Open the extracted guide with the vault unavailable.
- [ ] Cancel midway and simulate a destination error. Preserve existing files, avoid reporting a
  partial archive as complete and keep the editor responsive.

## 6. Maintain a collection

### ES-26 Benchmark a vault with at least 1,500 Screenshots

**Can start independently.** Use synthetic fixtures only. Establish a baseline before enabling the sidebar.

- [ ] Include large images, sequences, repeated embeds, archived notes, missing attachments and
  unembedded images. Record expected usage counts and findings for comparison.
- [ ] Record the machine and fixture version, first and repeated open times, peak memory, interaction
  latency during a scan, thumbnail reads and time to stop. Repeat after changing a single image.
  Measure OCR separately.

### ES-27 Browse Screenshots by note, folder and vault

**Depends on** ES-05, ES-09, ES-26.

- [ ] Offer optional, searchable results with thumbnail, usage, status and actions. Include missing
  Originals where editing data indicates one is expected, Outside edits, unused images, Pending
  recognition, shared files, age and Reversible pixelation.
- [ ] Verify the fixture counts. Load thumbnails on demand, reuse unchanged data, release unused
  images and cancel promptly. Browsing and cancelling cause zero vault writes. Check that drawing
  remains usable during a scan and while OCR runs separately.

### ES-28 Record a review date and manual outdated flag

**Depends on** ES-24, ES-27.

- [ ] Let an author record the last review date and mark or clear an outdated Screenshot. Verify
  status after reopening and renaming. Age alone never sets the flag.
- [ ] Show the same status in collection results and export review. Leave product versions and
  recurring review schedules for later.

### ES-29 Preserve a Named version on explicit request

**Depends on** ES-04, ES-07, ES-22.

- [ ] Save an explicitly named state and retrieve it after replacing the current Screenshot.
  Repeated ordinary saves and replacements create no automatic history.
- [ ] Verify permanent Redactions at creation and check earlier versions when a later Redaction is
  made. Test a moved field between captures. Never assume a rectangle on one version covers another.
- [ ] Demonstrate that exports and automatic OCR never pick up a historical version by accident.

### ES-30 Create a static before-and-after Comparison

**Depends on** ES-04, ES-15, ES-22. Add Named versions as sources once ES-29 is available.

- [ ] Arrange two images horizontally or vertically. Edit each caption and set of marks independently
  without altering the inputs. Verify that both views respect their Crops and concealment.
- [ ] Inspect a pair of tall dialogs and a pair of wide configuration screens in a static export.
  Both states must be readable without playback or the plugin.
