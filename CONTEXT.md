# Editable Screenshots

Marking up screenshots in Obsidian so the marks stay editable after saving.

## Language

### Images

**Screenshot**:
A PNG, JPEG or WebP image in the vault that the editor can open; any such image except an Original or an animated image the plugin did not make, which the editor refuses so it is never flattened to its first frame. Once edited, it shows its marks and crop drawn in.
_Avoid_: Image (when the editable kind is meant), picture, rendered screenshot

**Original**:
The copy of a Screenshot as it was before any mark or crop, kept beside it so the marks stay editable. In a Screenshot sequence each Frame has its own Original.
_Avoid_: Source image, backup

**Originals folder**:
The folder beside a Screenshot, under the name chosen in Settings, that keeps its Original and marks, or the Frames of a Screenshot sequence. Every folder with an edited Screenshot has one of its own; changing the name in Settings can move all of them to it.
_Avoid_: Backup folder, hidden folder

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
The visible bounds of a Screenshot. Marks outside the bounds are kept and become visible again when the crop is widened.

### Marks

**Mark**:
An editable annotation on a Screenshot. Step markers, highlights, arrows and pixelation are kinds of marks.
_Avoid_: Annotation, markup

**Step marker**:
A numbered mark that identifies a step in a Screenshot. Its number reflects its place in the sequence of step markers; in a Screenshot sequence the numbering continues from one Frame to the next. Each one keeps its own Step style.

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

**Line style**:
The colour and size of a Highlight or Arrow. Size means the thickness of the Highlight outline or the thickness of the Arrow shaft and the size of its head.

**Default line style**:
The Line style a new Highlight or Arrow gets when placed. Each kind has its own default, and each placed mark keeps the style it already has.

**Pixelation**:
A mark that obscures part of a Screenshot by coarsening its pixels.
_Avoid_: Blur, redaction

**Secure pixelation**:
Pixelation that is also burned into the Original, so the clear pixels are kept nowhere. It can be moved, but the area it once covered stays coarse.

**Reversible pixelation**:
Pixelation that only the Screenshot shows; the Original keeps the clear pixels, so the pixelation can be removed without a trace.

### Editor

**Edit button**:
The pen control that appears on an embedded Screenshot under the pointer and opens it in the editor.
_Avoid_: Pen icon, edit icon, hover icon

### Image text

**Recognized text**:
The text that OCR extracts from a Screenshot as the note displays it, including its marks and crop. For a Screenshot sequence it is the text of every Frame, in Frame order. It exists so Search can find the Screenshot, not as a faithful transcription: words OCR is unsure of, and lines that are noise such as text read from icons, are left out, because a wrong word does more harm than a missing one.
_Avoid_: Screenshot metadata, transcription, OCR result

**Text recognition area**:
A rectangle drawn on a Screenshot in the editor to limit its Recognized text to what the note displays inside it. A Screenshot may have several; one without any is read whole, unless Area-only recognition is on. Text recognition areas belong to the Screenshot, like its marks, so every Embedding note sees the same ones. Unlike a Mark, a Text recognition area is never shown in the note, and it can't reveal what a Pixelation hides or what lies outside the Crop.
_Avoid_: Text area (its former name, which reads like a box for typing text onto the Screenshot), OCR region, selection, OCR mark

**Area-only recognition**:
An optional vault-wide mode in which only text inside Text recognition areas is ever recognized. A Screenshot, or a Frame of a Screenshot sequence, without Text recognition areas contributes no Recognized text, and a Screenshot with none at all gets no Image text section, much like a Standalone image.
_Avoid_: Text-area-only recognition (its former name), selection mode, strict mode, areas-only OCR

**Embedding note**:
A note that displays a Screenshot as an embed. Search matches on the Screenshot's Recognized text lead to this note.
_Avoid_: Parent note, owning note

**Standalone image**:
A Screenshot with no Embedding note. Its text is not recognized, because no note exists for a search to lead to.

**Image text section**:
A section stored beneath the first embed of a Screenshot in an Embedding note. It holds the Screenshot's Recognized text, Fingerprint, Text recognition areas and Recognition version. When shown, it appears collapsed by default.
_Avoid_: OCR block, text callout

**Pending recognition**:
The state of a Screenshot in an Embedding note after an older Indexing device clears stale Recognized text. The note shows the Screenshot on its own and keeps the minimum Recognition version required to read it again.

**Recognition version**:
The ordered revision of the plugin's recognition rules. The revision that last produced Recognized text sets the minimum revision for its next read.
_Avoid_: Plugin version, OCR engine version

**Indexed folder**:
A folder the user chooses to have indexed. A Screenshot's text is recognized only when its Embedding note is in an Indexed folder, wherever the Screenshot itself is stored.
_Avoid_: Included folder, watched folder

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
