# Editable Screenshots

Marking up screenshots in Obsidian so the marks stay editable after saving.

## Language

### Images

**Screenshot**:
A PNG, JPEG or WebP image in the vault that the editor can open; any such image except an Original or an animated image the plugin did not make, which the editor refuses so it is never flattened to its first frame. Once edited, it shows its marks and crop drawn in.
_Avoid_: Image (when the editable kind is meant), picture, rendered screenshot

**Original**:
The image kept beside a Screenshot so its marks and Crop stay editable, with Secure pixelation and Redaction permanently applied. In a Screenshot sequence each Frame has its own Original.
_Avoid_: Source image, backup

**Originals folder**:
The folder beside a Screenshot, under the name chosen in Settings, that keeps its Original and marks, or the Frames of a Screenshot sequence. Every folder with an edited Screenshot has one of its own; changing the name in Settings can move verified Originals, marks and Frames. The editor remembers previous vault paths to check for Reversible pixelation, even where earlier marks are no longer editable.
_Avoid_: Backup folder, hidden folder

**Editing format**:
The versioned description of the editable parts of a Screenshot or Screenshot sequence. An editor can display the finished image even when it cannot interpret all the editing information.
_Avoid_: Recognition version, image format, plugin version

**Screenshot copy**:
A Screenshot made by duplicating another. On its first edit it gets its own Original, marks and Text recognition areas (for a Screenshot sequence, its own Frames), copied from its source, and the two diverge from then on.
_Avoid_: Duplicate (unlike the OneNote add-in, a copy's marks stay editable)

**Orphaned Original**:
An Original whose Screenshot can no longer be found under its name, for example after a rename outside Obsidian.

**Fingerprint**:
The record of exactly how a Screenshot looked at one moment. The marks keep the Fingerprint from when the editor last saved the Screenshot; a match pairs a renamed Screenshot or a Screenshot copy with its Original again. An Image text section keeps the Fingerprint of the Screenshot its Recognized text was read from; a mismatch means the text is out of date.
_Avoid_: Hash, checksum

**Outside edit**:
A change to a Screenshot by another program after the editor last saved it, recognised because the Screenshot no longer matches its Fingerprint.

**Replacement**:
A new capture the author chooses to take the place of an existing Screenshot. The author can transfer and adjust the previous marks before saving.
_Avoid_: Outside edit, restore

**Named version**:
A finished image that the author deliberately keeps under a name such as “Before migration”. Marking it as sensitive blocks reuse in the plugin and leaves its pixels intact.
_Avoid_: Original, automatic backup

**Comparison**:
A static image showing two views side by side or one above the other, each with its own caption and marks.
_Avoid_: Screenshot sequence

**Screenshot sequence**:
A Screenshot made of two or more Frames that play one after another in a loop, each for the same interval. The note embeds it like any other image, and it plays without the plugin. A Screenshot becomes a Screenshot sequence when a second Frame is added, and becomes a plain Screenshot again when only one Frame is left.
_Avoid_: GIF, slideshow, animation, walkthrough

**Frame**:
One image in a Screenshot sequence, with its own Original, marks, Crop and Text recognition areas. A Frame belongs to exactly one Screenshot sequence and is never a Screenshot of its own.
_Avoid_: Slide, page

**Note image**:
A still Screenshot embedded in a note that also embeds the Screenshot sequence being edited, offered when adding Frames. That note is the one the editor was opened from or, failing that, the active note if it embeds the sequence, or else every Embedding note of the sequence. Adding one makes a Frame from it the way a Screenshot copy is made, so its marks stay editable; the Note image itself stays in the note. A Note image that still matches the Fingerprint of an image a Frame of the sequence was made from is shown but can't be picked again; once edited, it can be picked again.
_Avoid_: Source image, note attachment

**Crop**:
The part of the captured image visible in the Screenshot. A Crop can hide marks on the image without removing them.

**Canvas**:
The full area of the Screenshot, including the cropped image and any space added around it for marks.
_Avoid_: Crop, Original

### Marks

**Mark**:
An annotation on a Screenshot, such as a Step marker, Highlight, Arrow, Magnifier, Text label, Spotlight, Pixelation or Redaction.
_Avoid_: Annotation, markup (the verb "annotate" stays in the one-line plugin pitch, where people search for it)

**Step marker**:
A numbered mark that identifies a step in a Screenshot. Its number follows its position in the ordered steps, and it keeps its own Step style.

**Starting number**:
The number of a Screenshot's first Step marker, even when the Crop hides that marker. A Screenshot sequence has one Starting number and counts steps across Frames.

**Step style**:
The size and the two colours of a Step marker: the fill of the circle and the ink of its number and ring. Size is Small, Medium or Large, and it grows with the width of the Crop. Colours come as a pair, picked from a fixed palette or chosen freely (custom).
_Avoid_: Theme, appearance

**Default step style**:
The Step style a new Step marker gets when it is placed. Changing it never changes Step markers already placed, and changing a placed Step marker never changes it.
_Avoid_: Last used style

**Highlight**:
A rectangular outline around an area of the Screenshot, with the interior left unfilled.
_Avoid_: Box, frame

**Arrow**:
A mark that points from a start to a tip at a small target.

**Magnifier**:
A rectangular mark showing an enlarged detail from the visible image, optionally connected to its source by a line. The detail respects the Crop, Pixelation and Redaction.
_Avoid_: Editor zoom

**Text label**:
Text the author places on the Canvas, optionally connected to a target by a line. It appears in the saved Screenshot.
_Avoid_: Text recognition area, Inserted Markdown

**Spotlight**:
A mark that draws attention to one or more areas by dimming the surrounding image. Dimmed content remains visible.
_Avoid_: Highlight, Redaction

**Line style**:
The colour and size of a Highlight or Arrow. Size means the thickness of the Highlight outline or the thickness of the Arrow shaft and the size of its head.

**Default line style**:
The Line style a new Highlight or Arrow gets when placed. Each kind has its own default, and each placed mark keeps the style it already has.

**Pixelation**:
A mark that obscures part of a Screenshot by coarsening its pixels.
_Avoid_: Blur, redaction

**Secure pixelation**:
Pixelation that is also burned into the Original. It can be moved, but the area it once covered stays coarse.

**Reversible pixelation**:
Pixelation that only the Screenshot shows; the Original keeps the clear pixels, so the pixelation can be removed without a trace.

**Redaction**:
A solid, opaque rectangle that permanently replaces the covered pixels in both the Screenshot and its Original on save.
_Avoid_: Pixelation, blur

**Redaction preset**:
An Annotation preset containing only Redactions.
_Avoid_: Redacted Screenshot, automatic redaction

### Editor

**Draft screenshot**:
A capture under review after a paste into a note, before it has an attachment or an embed.
_Avoid_: Original, Standalone image

**Annotation preset**:
A named collection of marks, a Crop, Canvas margins or Text recognition areas that an author can reuse in whole or in part on another Screenshot.
_Avoid_: Screenshot copy

**Instructions panel**:
The part of the editor where an author drafts a caption and descriptions for Step markers. Each description follows its marker while the author edits the Screenshot.

**Pinned tool**:
A tool the author chooses to keep on the editor toolbar on one device.

**Edit button**:
The pen control that appears on an embedded Screenshot under the pointer and opens it in the editor.
_Avoid_: Pen icon, edit icon, hover icon

### Screenshots in notes

**Embed**:
One occurrence of a Screenshot displayed in a note. Two appearances of the same Screenshot in one note count as two embeds.
_Avoid_: Attachment, link

**Embedding note**:
A note that displays a Screenshot in at least one Embed. Search matches on the Screenshot's Recognized text lead to this note.
_Avoid_: Parent note, owning note

**Edit scope**:
The author's choice of which embeds an edit or Replacement should affect. The choices are This occurrence, This note and Everywhere.

**Inserted Markdown**:
Content an author asks the editor to add to an Embedding note, such as a caption, instructions, a configuration table or a code block. The authors own this content and can edit it freely, even when it came from OCR.
_Avoid_: Image text section, synced instructions

**Documentation template**:
A named Markdown layout with placeholders for a Screenshot, its instructions and other fields the author fills in.
_Avoid_: Annotation preset

**Standalone image**:
A Screenshot with no Embedding note. It has no Image text section because there is no note for Search to lead to.

### Image text

**Extracted text**:
Text read on request from a temporary selection of the visible Screenshot for the author to review and reuse. It is independent of the Recognized text kept for Search.
_Avoid_: Image text section

**Recognized text**:
The text that OCR extracts from a Screenshot as the note displays it, including its marks and crop. For a Screenshot sequence it is the text of every Frame, in Frame order. Search depends on exact labels, paths, commands and error codes. OCR leaves out uncertain words and noise such as text read from icons because a wrong word does more harm than a missing one.
_Avoid_: Screenshot metadata, transcription, OCR result

**Text recognition area**:
A rectangle drawn on a Screenshot in the editor to limit its Recognized text to what the note displays inside it. A Screenshot may have several; one without any is read whole, unless Area-only recognition is on. Text recognition areas belong to the Screenshot, like its marks, so every Embedding note sees the same ones. Unlike a Mark, a Text recognition area is never shown in the note, and it can't reveal what a Pixelation hides or what lies outside the Crop.
_Avoid_: Text area (its former name, which reads like a box for typing text onto the Screenshot), OCR region, selection, OCR mark

**Area-only recognition**:
An optional vault-wide indexing mode in which only text inside Text recognition areas contributes to Search. A Screenshot or Frame without Text recognition areas contributes no Recognized text, and a Screenshot with none at all gets no Image text section.
_Avoid_: Text-area-only recognition (its former name), selection mode, strict mode, areas-only OCR

**Image text section**:
A section the plugin maintains for search beneath the first embed of a Screenshot in an Embedding note. It holds Recognized text, the Fingerprint, Text recognition areas and Recognition version, and appears collapsed by default when shown.
_Avoid_: OCR block, text callout

**Pending recognition**:
The state of a Screenshot in an Embedding note after stale Recognized text has been cleared and a fresh reading is still needed. The note shows the Screenshot on its own and keeps the minimum Recognition version required to read it again.

**Recognition version**:
The ordered revision of the plugin's recognition rules. The revision that last produced Recognized text sets the minimum revision for its next read.
_Avoid_: Plugin version, OCR engine version

**Indexed folder**:
A folder the user chooses to have indexed. The location of the Embedding note determines whether it receives Recognized text for Search, wherever the Screenshot itself is stored.
_Avoid_: Included folder, watched folder

**Indexing preview**:
The count of notes in Indexed folders selected for an indexing run. Other Embedding notes can still lose stale Recognized text for the same Screenshot, even outside those folders.
_Avoid_: Total notes affected

**Indexing device**:
A device on which image text indexing is switched on. Other devices with the plugin receive Recognized text only through sync.

**OCR engine**:
What reads Recognized text on an Indexing device: Windows OCR on Windows, Tesseract elsewhere. Devices with different OCR engines can read the same Screenshot differently, and neither replaces the other's Recognized text.
_Avoid_: OCR backend, recognizer

**Language data**:
The trained model that Tesseract needs for each language it reads. It is downloaded once per device and then used offline. Windows OCR needs none: it uses the OCR languages installed in Windows.
_Avoid_: Language pack, traineddata (except in code)

**Language data release**:
The release of this plugin's repository that holds the Language data. It is separate from the plugin's own releases and serves every plugin version that uses the same Language data.
_Avoid_: Data release, assets

### Export

**Portable export**:
A separate copy of a guide with ordinary Markdown links to the finished images it includes. It contains no Originals, editing metadata or Named versions.
_Avoid_: Vault backup

**Contact sheet**:
A single static image showing all the Frames of a Screenshot sequence in order.
_Avoid_: Comparison
