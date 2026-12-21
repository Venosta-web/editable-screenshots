# Editable Screenshots guide

The full manual for [Editable Screenshots](../README.md): every tool, setting and command.

> [!NOTE]
> This guide covers **0.8**. [Check the latest release](https://github.com/Venosta-web/editable-screenshots/releases/latest) or read the [0.7.4 guide](https://github.com/Venosta-web/editable-screenshots/blob/0.7.4/README.md). If you share or sync a vault, [update every editing device](#upgrading-a-shared-vault) before saving new marks.

[Install](#install) · [Make your first guide](#make-your-first-guide) · [How it works](#how-it-works) · [Tools and shortcuts](#tools-and-shortcuts) · [Replace a screenshot](#replace-a-screenshot) · [Browse screenshots](#browse-screenshots) · [Screenshot sequences](#screenshot-sequences) · [Export documentation](#export-documentation) · [Text in screenshots](#text-in-screenshots) · [Settings](#settings) · [Limits](#limits)

## Install

Requires **Obsidian 1.13 or later on desktop**. The editor supports PNG, JPEG and WebP. The only animations it can edit are [Screenshot sequences](#screenshot-sequences) made with the plugin.

In Obsidian, open **Settings → Community plugins → Browse**, search for **Editable Screenshots**, then install and enable it. It is also listed in the [community plugin directory](https://community.obsidian.md/plugins/editable-screenshots).

### Upgrading a shared vault

Before saving new kinds of marks, update Editable Screenshots to **0.8 or later** under **Settings → Community plugins** on every device used to edit screenshots, restore Originals or run batch changes. Versions through 0.7.4 can silently discard marks they don't understand when saving. Devices used only for viewing can keep displaying the finished images.

Starting with 0.8, the editor asks you to update if it encounters an unfamiliar editing format or mark. Editing, restoring and batch changes skip the affected screenshot, including the whole sequence if any one Frame is unsupported.

## Make your first guide

Try documenting the two paste options in the plugin’s own settings.

1. Take a screenshot of **Settings → Editable Screenshots → Pasting**. Paste it on its own line in a new note named `Setup`.
2. If the editor didn't open automatically, right-click the image and choose **Edit screenshot**. Choose **Step marker** and click each switch in order.
3. Open **Instructions** and choose **Numbered instructions**. For the first step, write “Turn on **Open editor after pasting an image**.” For the second, write “Turn on **Name images after note and heading**.”
4. Check the Markdown preview and choose **Save and insert instructions**. The text below the image is yours to edit. If you renumber the marks later, update the instructions in the note too.
5. Check the images and your text for sensitive details. Run **Export documentation** from the command palette. Select **ZIP archive**, then **Review before export**. Check the report, click **Choose destination…** and pick a folder outside the vault.

Extract `Setup.zip` and open `Setup.md` beside its `images/` folder. The editable Originals and saved versions stay in your vault.

## How it works

When you save an edited screenshot for the first time, the plugin keeps two files in a folder beside the image:

- the **Original** with the full uncropped image, permanent redactions and any Secure pixelation
- a JSON file with the crop, canvas margins, marks and a **fingerprint** of the saved image

Both carry the image's name. A [Screenshot sequence](#screenshot-sequences) keeps a folder named `<image>.frames` there instead, with each Frame's Original and one `sequence.json` for all of them. Renaming the image in Obsidian renames them as well. Deleting it moves them to the trash Obsidian is set to use (**Files and links → Deleted files**).

To restore the Original for a single view, clear all marks, the crop, canvas margins and any Text recognition areas. Reset the starting number to 1 and save. This removes the separate editing files. Pixels covered by saved redactions or Secure pixelation stay covered. A [comparison](#compare-two-screenshots) keeps both views editable even when you remove all marks.

The fingerprint lets the plugin find the Original again when the name no longer leads to it:

- **Renamed or moved outside Obsidian**, for example in a file manager or by Git: if Obsidian is running, the Original follows within a few seconds. Otherwise it is found the next time you open the image in the editor.
- **Copied**: the copy gets its own Original and marks the first time you edit it. From then on the two are independent.
- **Changed in another program** after it was last saved here: the editor asks whether to keep those changes, which drops the old marks, or restore the image from its Original.

> [!WARNING]
> With **Reversible** pixelation, the Original still shows what the pixelation hides in the embedded image. Don't share, publish or sync the folder of Originals anywhere you wouldn't put the unpixelated screenshot. **Secure** pixelation, the default for new installations, burns the pixelation into the Original as well.

## Using it

- **Hover** over an embedded screenshot and click the pen in its top-right corner, or
- **Right-click** an image in a note or in the file explorer and choose **Edit screenshot**, or
- put the cursor on an embedded image and run **Edit screenshot** from the command palette, or
- turn on **Open editor after pasting an image** and paste a screenshot (for example after Win+Shift+S or Cmd+Shift+4).

### Choose which embeds change

**Show usage** beside the tool hint lists every note that embeds the screenshot. Each entry gives the line and column, so you can tell two embeds on the same line apart. The list starts with the note and embed you opened. Press **Esc** or choose **Hide usage** to return to the previous panel at the same scroll position. If a change to the note makes the selection unclear, reopen the screenshot from the intended embed.

When you edit a shared screenshot from a note, **Save** asks where the changes should appear. You’ll only see options that give different results.

- **This occurrence** creates an editable copy for just the embed you opened.
- **This note** creates one editable copy for all embeds of this screenshot in the current note. Each keeps its display size.
- **Everywhere** updates the shared file. This is also what happens when you edit the file directly from the file explorer.

Copies live beside the shared file and have their own Originals, marks, Frames and Text recognition areas.

### Redact sensitive information

Use **Redact** for a password, account number or other secret. Pixelation can leave details recognisable. Drag a rectangle over the sensitive area, then right-click it or the tool button to choose black, white or a custom opaque colour.

Check every Frame and the embed count before saving. A warning stays visible even if you switch tools. **Save permanently replaces the covered pixels in the screenshot and its full Original**, even outside the crop and with Reversible pixelation on. Moving or removing a saved rectangle leaves the old area covered. A retry after a failed save also starts from the covered image.

- **Redact everywhere** changes the shared screenshot and its Original for every embed of that file.
- **Redacting a copy leaves the shared screenshot and its Original unchanged.** Other embeds can still show the sensitive information. To redact just one occurrence, open it from the note instead of the file explorer.

Remove secrets from [text labels](#add-a-text-label-or-callout) and your own Markdown too. Check [earlier named versions](#keep-a-named-version), comparisons, other copies, clipboard history, backups and previously synced versions separately.

### Tools and shortcuts

Letter shortcuts follow your keyboard layout. On QWERTZ, press the key labelled **Z** for Undo and **Y** for Redo with Ctrl or Cmd. The editor keeps physical key positions for non-Latin letters.

Open **More** for every available tool, including **Pixelate** and, when recognition is on, **Text recognition area**. To keep the current tool on the toolbar, choose **More** and pin it. Unpin and pin it again to move it to the end.

Tool names appear when the pinned tools fit on one row. In narrower windows the buttons switch to icons. Hover for the name and shortcut, or check the active tool’s shortcut in the hint below the image.

Choose **More → Customize toolbar** to see your three most recent tools, change pins, show or hide tool names, or reset the toolbar. The panel sits beside the image in wide windows and below it in narrow ones. Press **Esc** inside the panel to collapse it. The layout, recent tools and open panel stay on this device. Default mark styles stay with the vault.

Use **Tab** to reach the toolbar, **More**, **Cancel** and **Save**. Choose a tool from the menu with the arrow keys and **Enter**. Select a mark to edit its style or delete it from the toolbar. With **Crop** active, **Remove crop** restores the full image.

In **Settings → Editable Screenshots → Shortcuts in the editor**, choose **Ctrl/Cmd** plus a letter or digit, optionally with **Shift**, or choose **No shortcut** to free a key. A combination already assigned to another tool shows that tool’s name. **Restore defaults** resets tool shortcuts on this device and keeps your toolbar layout. Save, Undo, Redo and clipboard shortcuts stay available.

With the cursor on an embed, run **Edit screenshot**, **Replace screenshot** (stills only) or **Add a Frame to a screenshot** from the command palette. Assign hotkeys for these commands and **Review screenshots in this note** in **Settings → Hotkeys**.

While typing in a field, you can paste, delete or undo text without editing the image. With a written draft, **Ctrl/Cmd+S** and the guide’s **Ctrl/Cmd+Enter** work inside **Instructions**. Move focus back to the canvas to use the other editor shortcuts.

| Tool | Default shortcut in the editor |
| --- | --- |
| Highlight | Ctrl/Cmd+R |
| [Step marker](#number-and-reorder-steps) | Ctrl/Cmd+I |
| Arrow | Ctrl/Cmd+L |
| Pixelate | Ctrl/Cmd+B |
| [Redact](#redact-sensitive-information) | Ctrl/Cmd+Shift+B |
| [Text label](#add-a-text-label-or-callout) | Choose **More → Text label** or assign a shortcut |
| [Magnifier](#enlarge-a-detail) | Choose **More → Magnifier** or assign a shortcut |
| [Spotlight](#spotlight-one-or-more-controls) | Choose **More → Spotlight** or assign a shortcut |
| [Write a caption or step instructions](#write-captions-and-step-instructions) | Ctrl/Cmd+Shift+I or **Instructions** |
| Describe the selected step or edit a text label, magnifier or Spotlight dimming level | F2 |
| [Extract text to copy, label or insert](#reuse-text-from-a-visible-area) | Ctrl/Cmd+Shift+T or **More → Extract text** |
| [Text recognition area](#choose-what-to-index) (only while text recognition is on) | Ctrl/Cmd+T |
| Crop | Ctrl/Cmd+Shift+X |
| Undo | Ctrl/Cmd+Z |
| Redo | Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y |
| Save and close | Ctrl/Cmd+S or Enter |
| Select the next or previous mark | Tab, Shift+Tab |
| Add the next mark to the selection | Shift+Space in Select |
| Select all visible marks | Ctrl/Cmd+A |
| Duplicate selection | Ctrl/Cmd+D |
| Copy the selection | Ctrl/Cmd+C |
| Paste marks or add an image as a Frame | Ctrl/Cmd+V |
| Move the selection | Arrow keys (hold Shift to move further) |
| Resize a mark or move a line endpoint or magnifier source | Alt/Option+arrow keys |
| Place a mark with the current tool | Space |
| Delete the selection | Delete or Backspace |
| Clear a group, return to Select, or close | Esc |
| Open the selection menu, including style options for a single mark | Shift+F10 or the Menu key |

If you previously assigned **Ctrl/Cmd+D** to a tool, it keeps that shortcut until you change it. You can always duplicate selected marks from the toolbar.

### Select and reuse marks

With **Select** active, **Shift-click** marks to add them to the selection or remove them. On the canvas, **Tab** selects one mark and **Shift+Space** adds the next. **More → Select all visible marks** or **Ctrl/Cmd+A** selects the marks in the current Frame, leaving marks outside the crop and Text recognition areas alone.

Drag any selected mark or use the arrow keys to move the group. **Duplicate selection** makes copies in the same Frame and selects them so you can move them together. Copies keep their spacing, styles and order. Step markers get the next numbers. One **Undo** reverses a drag, a run of arrow keys, a duplication or a deletion for the whole selection. Click one member to select it alone or press **Esc** to clear a group.

To reuse marks, press **Ctrl/Cmd+C** or right-click and choose **Copy selection**. Open another screenshot or switch Frames, then press **Ctrl/Cmd+V**. The editor keeps the last selection in memory for this vault and puts a temporary reference on the clipboard. If you copy an image next, pasting it adds a Frame. **More → Paste last copied marks** still retrieves the marks until you copy another selection or reload the plugin.

Pasted marks keep their styles, order and pixel positions relative to the top left of each visible crop. **Undo** removes the whole paste from the destination. The source stays unchanged. If the editor lists clipped or hidden marks, use **Fit selection** to move them into view. It scales the group down only when needed. If you lost the selection, choose **Select reused marks** first.

**Check reused redactions on each destination Frame before saving.** Confirm that the sensitive areas are covered. Changing a redaction or the crop requires a fresh check.

Highlights and arrows also keep their own size and colour. Right-click a placed mark to edit it, apply its style to every mark of that kind on the screenshot, or use its style for new ones. Right-click the **Highlight** or **Arrow** button to edit that tool’s default. Size changes the thickness of a highlight outline or arrow shaft and the size of the arrowhead.

### Number and reorder steps

By default, step markers are numbered in the order you place them. Deleting one closes the gap. Each step marker keeps its own size (Small, Medium or Large) and colours. Right-click a step marker to change them, apply them to all step markers, or use them for new ones. Right-click the **Step marker** button to choose the size and colours of the markers you place next. The dot on the button shows them. A mark outside the crop is kept and comes back when you widen the crop.

To add a missing step, right-click a marker and choose **Insert step before** or **Insert step after**. Click where the new marker should go, or press Space to place it in the centre. Esc cancels. Later Frames continue from the new total.

To reorder steps in the current Frame, choose **More → Step list**. Drag a step onto another or use Alt/Option+↑ or ↓ on a focused row. You can also right-click a marker, choose **Change step number**, enter the new number and press Enter. Each marker keeps its position and style. Steps outside the crop in this Frame keep their numbers. For example, if step 5 is hidden, inserting after step 4 creates step 6.

Choose **More → Step numbering** or right-click a step marker to set the **Starting number** for the whole screenshot. When editing an embed in a note, choose **Continue from previous screenshot** to fill in the next number, then **Apply**. The first screenshot under a heading suggests 1. Steps count across all Frames, including steps hidden by the crop. If the preceding screenshot has steps 4–6 with step 5 hidden, the suggestion is 7.

The number is saved with the screenshot. Every embed of that file shows the same numbers. Moving embeds later leaves the numbers and your written instructions alone. To change only one occurrence of a shared screenshot, save a local copy when prompted.

### Save or discard a draft

**Unsaved changes** appears beside the editor title until you save. If you close the editor with **Cancel**, the ✕, a click outside it or **Esc** in Select, you can save, discard the changes or keep editing.

With **Open editor after pasting an image** on, a single pasted screenshot stays in memory as a draft. **Save** creates the attachment even if you made no edits, inserts the embed and puts the cursor on the next line. **Discard** leaves the vault and note unchanged. Closing Obsidian before saving can lose the draft. Pasting an image on the editor canvas still adds a Frame.

### Add space around a screenshot

Choose **More → Canvas margins**. Enter the number of pixels to add on each side of the crop. Choose a colour or check **Transparent**, then select **Apply**. The chequered preview shows where the note background will show through. PNG and WebP support transparency. JPEG needs a solid colour.

Place a step marker in the extra space or draw an arrow from the margin to a control. Highlights can extend into the margins too. Redaction, pixelation and Text recognition areas work on the captured image.

Margins belong to the current Frame. Resizing them keeps marks aligned with the capture. **Crop** shows the Original so you can adjust the visible area separately. **Clear margins** followed by **Apply** removes the extra space. Marks that no longer fit stay editable when you add the space back.

### Prepare a guide from a documentation template

Put the cursor on a screenshot and run **Use documentation template** from the command palette. To include a caption or step descriptions you’re writing in the editor, choose **Instructions** on the toolbar and then **Template** in the panel header.

1. Pick **Installation**, **Configuration**, **Troubleshooting** or a named template from your vault.
2. Edit the fields and check the Markdown preview. **Use indexed text** copies the current image text from this note for you to review. It doesn’t start recognition. You can also type or paste text, including for a new or edited screenshot.
3. Choose **Insert guide** or, in the screenshot editor, **Save and insert guide**. The layout reuses the selected embed. If you omit that image, the guide goes below it. **Cancel** discards the preview.

The inserted Markdown belongs to the note. Later template changes, redactions and OCR updates leave it alone. Remove any sensitive text from the guide itself.

![A shared export checklist template with six editable fields beside the Markdown preview](documentation-template.jpg)

Under **Settings → Editable Screenshots → In notes → Manage templates**, start with an example, enter a name and edit the layout. Use `{{title}}`, `{{screenshot}}`, `{{instructions}}`, `{{expected_result}}`, `{{verification}}` and `{{recognized_text}}`. Separate sections with a blank line. A section with only empty fields is skipped, including its heading. Field values can contain Markdown, and placeholders inside a value stay literal.

**Save template** shares the name and layout through the vault’s plugin settings. The values you enter in a preview stay out of those settings.

### Write captions and step instructions

Open a screenshot from a note or paste a new draft, then choose **Instructions** on the toolbar (the document icon in narrow windows). The same action is available under **More**. To start from a note, put the cursor on an embed and run **Write screenshot instructions** or **Write screenshot caption** from the command palette. If you assigned **Ctrl/Cmd+Shift+I** to a tool, it keeps that shortcut.

Choose **Numbered instructions**, **Checklist**, **Configuration table** or **Caption only**. A caption is optional with any of the first three formats. Set the vault default under **Settings → Editable Screenshots → In notes → Default instruction format**. Changing the format in the panel applies only to this insertion.

With the panel open, place a step marker and type its description. For an existing marker, right-click it and choose **Describe step**, or select it and press **F2**. For a table, enter the setting and its expected value. Descriptions follow their markers when you reorder steps or undo a change.

The Markdown preview includes visible steps with text across all Frames. The numbers match the image. If the crop hides step 5, you’ll see `- **4.** Select the adapter` and `- **6.** Apply the changes`.

Choose **Save and insert instructions** or **Save and insert caption**. The text goes below this occurrence of the image and any generated **Image text** section. It follows the surrounding list or quotation. In an open editor, the cursor lands on the next line. For an image in a table or several images on one line, give the image its own line first.

Closing the panel with **Esc** keeps your draft in the screenshot editor. With a draft, **Save…** and **Ctrl/Cmd+S** ask whether to insert it, keep editing or discard the text. **Save image only** discards the draft. If the image is unchanged, **Discard draft** closes the editor without rewriting the image.

Check the preview before inserting. A crop, a change of format or a template can leave out written steps or table values. The editor warns you before dropping that text. After insertion, edit the text directly in the note. Renumbering steps, redactions and text recognition leave it alone.

### Reuse text from a visible area

Choose **More → Extract text** or press **Ctrl/Cmd+Shift+T**. From a note you can also put the cursor on an image and run **Extract text from screenshot**. This works with indexing off. An existing tool assignment for this shortcut takes precedence.

1. Drag around a command, error message or other text. With the image focused, **Space** reads the whole visible Frame.
2. Compare the result with the full-resolution selection above it. Correct any errors, especially punctuation, spacing and similar-looking characters.
3. Choose how to use the corrected text.

- **Copy text** copies plain text, including line breaks.
- **Use as label** opens the [text label editor](#add-a-text-label-or-callout) with your corrections. Choose a style and select **Apply**. The label appears in a canvas margin if it fits, or beside the selection when space allows. Drag it or use the arrow keys to position it, then save the screenshot. **Cancel** in the label editor returns to the reviewed text.
- **Insert in note as…** is available for a screenshot opened from a note or pasted as a draft. Choose **Inline code**, **Code block** or **Markdown quote**. For a code block, choose a language or leave **Plain text** selected. Check the note name and Markdown preview, then choose **Save and insert text**.

Inserted text goes below the selected image and any generated **Image text** section, inside the surrounding list or quote. You can edit it in the note. Reindexing leaves those edits alone. **Save** keeps applied labels on the screenshot without inserting prose. **Cancel** leaves the note untouched.

Extraction uses the current crop and visible marks, including unsaved pixelation and redactions. The selection and corrections are temporary. Drawing a new selection, switching tools or changing Frames clears them. If the image changes while you’re turning a selection into a label, the draft closes. Reopen the screenshot after an outside edit to read the updated image.

Extraction leaves saved **Text recognition areas** and indexing settings unchanged. It uses the same [local OCR engines and language data](#network-files-and-privacy) as search. If a language file is unavailable, use **Import language data file** and try again. A later redaction cannot remove text you have already copied or inserted.

### Add a text label or callout

Choose **More → Text label** and click on the image or in a margin. Press **Space** to place a label in the centre. Type or paste your text, using **Enter** for a new line. Choose **Plain**, **Warning**, **Shortcut** or **Code**. You can switch the background and monospace font on or off for any style. Select **Apply** or press **Ctrl/Cmd+Enter**.

For a callout, check **Connecting line**. Drag its round endpoint to the control you want to point out. Moving the label leaves the endpoint in place. Duplicating the label or moving it with a group carries the endpoint along.

With **Select** active, double-click a label or select it and press **F2** to edit it again, even after reopening the screenshot. The saved image shows the label in any image viewer. **Redaction** covers label pixels in the image, but the editing files still contain the text. Remove sensitive text from the label itself.

### Enlarge a detail

Choose **More → Magnifier** and drag a rectangle around a small field or control. The editor places a 2× enlargement in a canvas margin if it fits, or beside the source. Drag the enlargement to reposition it. With the enlargement selected, drag the round handle to move the source or the square handles to resize it.

Double-click the enlargement or press **F2** to preview a different zoom level, border colour or connecting line. Choose **Apply** to keep the changes. You can also press **Space** with the Magnifier tool active, move the enlargement with the arrow keys and move the source with **Alt/Option+arrow keys**.

Redact or pixelate the **source** to cover the detail in both places. Cropping out part of the source leaves that part of the enlargement blank. Widening the crop brings it back. Use permanent redaction for sensitive information.

To reuse the layout, include **Magnifier** and any needed **Canvas margins** in an annotation preset. Each screenshot supplies its own pixels.

### Spotlight one or more controls

Choose **More → Spotlight** and drag around each control you want to keep bright. Overlapping areas stay bright. The **Dimming** slider adjusts the surrounding image from 10% to 85% for the whole Frame. **Dimmed content stays visible. Use Redact for sensitive information.**

Press **Esc** to switch to **Select**. Drag a bright area to move it, resize it with the handles or press **Delete** to remove it. Press **F2** to adjust dimming with the arrow keys, then **Enter** to return to the image.

The areas stay editable after saving. If you crop them all out, dimming stops until you bring one back into view. Include **Spotlight** in an annotation preset to reuse the areas and dimming level. A Frame that already has Spotlight areas keeps its own level.

### Reuse a layout

After saving a screenshot, choose **More → Reuse last crop** or **Reuse last redactions** on the next image. The editor remembers each separately on this device, using the active Frame when you save. Saving an image without a crop or redactions keeps the previous ones available.

For a recurring layout, choose **More → Save annotation preset**. Name it and check the crop, canvas margins, mark types and Text recognition areas to include. For a redaction preset, check just **Redaction**. Saving a preset immediately stores its name, source dimensions and selected items in the vault settings. Anyone who syncs those settings can read included label text. The preset contains no screenshot pixels.

Choose **More → Apply annotation preset**, pick a name and uncheck anything you want to skip. The layout scales to the full Original. Marks and areas are added to the active Frame, keeping existing items in place. The preset replaces your crop or margins only if you check them. Text recognition areas are available when image text recognition is on. One **Undo** reverses the whole application. To remove a preset from the vault settings, select it in this dialog and confirm **Delete preset**.

## Replace a screenshot

Open a saved still and choose **Replace screenshot** beside **Add Frame**. Pick a source for the new capture.

- **From clipboard** uses the image you copied. Pasting directly into the editor still adds a Frame.
- **From file…** opens the file chooser for a PNG, JPEG or WebP image.
- **From vault…** searches other images by name or folder path. It reads the image as it appears in the note, including any visible marks and crop.

The editor previews the capture in memory and leaves the source file untouched. Cancelling the picker or choosing an unreadable image keeps the current edit. The vault picker excludes the current screenshot and Originals. The file chooser also skips files whose contents match the current screenshot or its Original.

If the screenshot has marks, a crop or Text recognition areas, **Align annotations** suggests keeping their pixel positions for a same-size capture or scaling them to the new dimensions. Switch between these options, adjust the size and opacity of the previous capture, or drag it to line up the two images. With the preview focused, the arrow keys move the overlay one pixel at a time. Hold Shift to move ten.

The preview flags areas outside the new capture and clips partial areas at the edges. Move or scale the overlay until each area is at least partly visible and all step markers and arrow ends are inside. **Apply alignment** removes the overlay and returns to the editor, where you can adjust individual marks. The overlay is never saved.

Check each transferred redaction on the new image and confirm the checkbox before saving, even if the image size stayed the same. If a redaction extends beyond the crop, the editor opens the **Crop** tool so you can check the whole capture.

**Undo** brings back the previous capture and your edits. **Discard changes** leaves the vault untouched. On **Save**, choose which embeds to update. **Everywhere** keeps the filename and format of the still. Local choices use an independent copy. If the screenshot, Original or editing records have changed since you opened the editor, reopen it to review the latest version before replacing it.

## Browse screenshots

Run **Browse screenshots** from the command palette to open the **Screenshots** sidebar. Search by
image name, path or note name. **Current note** follows the order of the embeds. **Current folder**
includes images stored in that folder and its subfolders, plus images embedded by notes there.
**Whole vault** also finds images with no embeds.

Each image appears once. The count includes repeated embeds across the vault. When fewer occur in
the selected scope, **here** shows the local count. Click an image to open its note at the embed,
or the image itself if there’s no embed in scope. Use the pencil to edit. For repeated images,
choose the note and position first.

**Missing Original** means an editing record points to a missing Original or Frame. An image with
no editing record or Original is **Unedited**. Choose a filter under **All screenshots** to narrow
the results. You can combine any filter with a search.

Filtered results name a next action. For a missing Original, choose **Open in note** to check the
embed or **Open image** to inspect an image with no embed in scope. For an outside edit or
reversible pixelation, choose **Edit**. Choose **Review** to check an outdated image or its versions.

- **Outside edit** means the finished image differs from the Fingerprint saved by the editor.
- **Shared** finds images embedded in multiple notes. **Unused** finds images with no embeds anywhere
  in the vault. Repeating an image within one note increases its usage count.
- **Pending recognition** finds an embed in the selected scope waiting for fresh text recognition.
- **Reversible pixelation** warns that the Original can still show the pixels beneath a pixelated area.
- **Modified before…** uses the finished image’s last modification date. The cutoff defaults to
  one year ago. Choose any date to review older captures. Age never marks a screenshot outdated.
- **Marked outdated** finds screenshots an author flagged. **Named versions** finds screenshots
  with saved copies. **Versions to review** shows copies awaiting a redaction check or marked as sensitive.
- **Incomplete check** identifies results where a note, image or editing record couldn’t be checked.
  Refresh to retry.

The sidebar reads editing records and compares finished images with saved Fingerprints when
available. Thumbnails load as they come into view. Browsing and cancelling a scan leave vault files
unchanged. Refresh to restart a cancelled scan.

### Record a review

Choose **Review and versions** from the screenshot’s context menu or use the clipboard icon in
the sidebar. Enter a date or choose **Today**. You can also select **Mark as outdated**. Choose
**Save review** to apply either change. To remove a date, choose **Clear date** and save.
Uncheck the flag and save to clear it independently.

The review follows the image when you rename it in Obsidian. Every note that embeds it shares
the same status. Browsing, editing and exporting leave the review date alone.

### Keep a named version

Before replacing a screenshot, open **Review and versions**, enter a name such as `Before migration`
and choose **Save named version**. This keeps the finished image with its current crop and marks.
Ordinary saves and replacements create no history. **Preview** fits the saved image in the dialog.
Select the image to inspect it at actual size, then select it again to see the whole image.
**Create separate image** makes a new attachment beside the current one and leaves the current
image intact. The new attachment can be indexed and exported like any other screenshot.

The plugin stores review details and named versions in `<filename>.versions` inside the Originals
folder. Anyone with access to the vault can read these files. Automatic text recognition and
portable exports skip them.

> [!WARNING]
> A later redaction leaves earlier copies unchanged. A password may be in a different place in
> each capture. Choose **Review earlier versions** after saving, or find the screenshot under
> **Versions to review** in the sidebar and choose **Review**. Check the whole image and every Frame.
>
> Choose **Mark as sensitive** if the image exposes private information. This blocks creating a
> separate image or comparison from that version. **Anyone with vault access can still read it.**
> Restrict access and change any exposed passwords. Save a new redacted version for sharing.
> Only choose **Mark checked** after confirming the version is safe to reuse.
> Check separate attachments, backups and previously shared exports independently.

## Compare two screenshots

1. Put the cursor on a blank line in a note and run **Create screenshot comparison** from the
   command palette. Choose two still images from the vault. To compare a screenshot with an earlier
   capture, choose the same file twice and select a named version for one view. Check flagged
   versions in **Review and versions** before reusing them.
2. Select either thumbnail to edit that view’s caption, marks and crop. While creating the comparison,
   you’ll see the source path and any named version beside the caption. These labels stay out of the
   saved comparison. The editor starts with **Side by side** for tall dialogs and **Stacked** for
   wide windows. Change the layout at any time.
3. Choose **Preview comparison** next to **Save** (the eye icon in narrow windows) to check the whole image. Click the preview to inspect it at actual
   size. Choose **Save** to insert a new PNG. Both views appear together in print and portable exports.
4. Open **Edit screenshot** on the comparison to change either view later.

The comparison starts from the finished images. Existing crops and marks on each input are part
of its pixels. The two inputs stay unchanged. Later edits to a source, including redactions, do
not update existing comparisons. Check each copy before sharing. The comparison’s Original holds
both views before any additional cropping and can contain pixels hidden by Reversible pixelation.

## Review a guide

Open a note and run **Review screenshots in this note** from the command palette. The review follows document order, including repeated embeds of the same image. Each preview shows its position, the current heading and nearby instructions. Browsing and skipping leave the note and attachments unchanged.

- Use **Page Up** and **Page Down** for Previous and Next. Press **S** to skip. Skipping the last screenshot finishes the review.
- Press **E** to edit or **R** to replace a still. The instructions remain visible while you work. Shared images use the usual edit scopes.
- Press **Ctrl/Cmd+Enter** for **Save & Next**. **Save** alone returns to the same preview. A failed save keeps the editor open for another attempt.

Moving away with unsaved edits, captions or step descriptions prompts you to save, discard or keep editing. **Skip** only offers discard or keep editing. Press **Esc** in the preview to end the review.

## Screenshot sequences

A **Screenshot sequence** shows several screenshots in one place, one after another in a loop, for example each step of a setup. The note embeds it like any other image: it is an animated WebP, so it plays on GitHub, in exports and on devices without the plugin.

![Opening the first of three screenshots in a note, adding the other two as Frames with Add Frame, dragging the last Frame forward in the filmstrip so the step numbers follow, and saving: the embed in the note plays the Frames in a loop](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/sequence.gif)

- Click **Add Frame** beneath the image to choose other still images embedded in the same note. Select one or more thumbnails and click **Add selected**. The images go after the current Frame in note order. Each Frame gets a copy of the image the way a copied screenshot does: its marks, crop and text recognition areas stay editable, and from then on the two are independent. An image marked up in another tool, or one changed in another program since it was last saved here, comes in as it appears in the note. The source images stay in the note.
- An image that is already a Frame of the sequence is listed as **Already a Frame** and can't be picked again, until you edit it or delete its Frame. Frames added from the clipboard, or with an earlier version of the plugin, don't count.
- Choose **From clipboard** or **paste** a screenshot directly into the editor to add it as the next Frame. When you open the editor from the file explorer, **Add Frame** reads the clipboard directly.
- The **filmstrip** beneath the image shows every Frame. Click one to edit it. Drag a Frame, or press Alt/Option+Left or Right on it, to move it. Right-click it, or press Shift+F10, to duplicate or delete it. Delete removes the focused Frame.
- **Each Frame shows for** sets how long every Frame stays on screen, from 0.5 to 10 seconds. The default is 2.
- Step markers are numbered across Frames: when the first Frame has steps 1 and 2, the second starts at 3.
- Undo and Redo cover every Frame, a deleted one included.

When a PNG or JPEG screenshot gets its second Frame, saving turns it into a WebP: `Setup.png` becomes `Setup.webp`, and Obsidian updates the links to it. If **Files and links → Automatically update internal links** is off, Obsidian asks first. Deleting Frames down to one makes it an ordinary screenshot again, still a WebP.

Frames of different sizes aren't scaled. The widest Frame sets the width and the tallest sets the height, including each Frame's canvas margins. Smaller Frames are centred on a transparent background, which shows the note's background.

[Text in screenshots](#text-in-screenshots) combines the text from all Frames in playback order in one Image text section. Each Frame has its own [Text recognition areas](#choose-what-to-index).

> [!IMPORTANT]
> [Update devices that edit the vault](#upgrading-a-shared-vault) before changing a sequence. Versions before 0.6 read only the first Frame for search and can replace the animation with that Frame on save. If that happened, reopen the screenshot in 0.8 to restore the sequence from its saved Frames.

## Export documentation

Open the guide and run **Export documentation** from the command palette. Expand **images/** to check the file list. The preview flags missing and excluded attachments. You can cancel to fix them or continue with text placeholders.

Choose an **Export format**, then select **Choose destination** and pick a parent folder outside the vault. Both formats contain the same files and use the same relative image links.

- **Folder** (default) creates `Setup/Setup.md` and `Setup/images/` for a guide named `Setup.md`. Share the entire `Setup` folder.
- **ZIP archive** creates `Setup.zip`. Extract it into a new folder before opening `Setup.md` so the `images/` folder is beside the note. The guide works offline without the plugin.

If the name is taken, the next copy is called `Setup (2)` or `Setup (2).zip`. Cancelling leaves the source and earlier copies intact. If the plugin can't remove an incomplete export, it tells you which copy to discard.

- The copy includes the current editor text and finished PNG, JPEG and WebP images. Repeated embeds share one copy, and images with the same filename get distinct names.
- Originals, editable Frame files, editing data, Named versions, generated Image text sections and pending recognition records stay out of the copy.
- Check your own instructions, code, properties and comments before sharing. They remain in the Markdown. The plugin leaves web links in place and never downloads remote images.

### Review before export

In either export command, select **Review before export** to check the guide before choosing a destination. The report lists missing files, Reversible pixelation, Pending recognition and any editing data it couldn't check. **Marked outdated** shows flags with any recorded review dates. Expand **Review dates** to see dates for other screenshots.

Expand the groups under **Excluded from this copy** to see which embeds, Originals, editing files and generated Image text sections stay behind.

Select a line number to jump to that part of the guide, or choose **Return to guide**. After editing, run the same export command in the same note. The review runs again on the current text with your previous format and sequence layout. These choices last only until you resume the review or reload the plugin.

Choose **Back to options** to change the format or layout. **Cancel** clears the choices. **Choose destination** lets you continue directly from the report.

> [!IMPORTANT]
> A clean report can't certify privacy. Check the finished images and read your own text before sharing. A command in a code block can still contain an old password you redacted in a screenshot.

### Print a guide or prepare a PDF

Run **Export documentation for print** to start with one still per Frame. Choose a destination and extract the ZIP if you used that format. Open the exported folder as a vault in Obsidian, then open the copied note and choose **More options → Export to PDF**. The copy works with the plugin disabled.

When the guide includes Screenshot sequences, either export command lets you change the layout before choosing a destination.

| Layout | Output |
| --- | --- |
| Animated WebP | Keeps the animation and timing. This is the default for **Export documentation**. |
| One still per Frame | Places a separate PNG for every Frame in playback order. This is the default for **Export documentation for print**. |
| One contact sheet per sequence | Combines all Frames into a numbered PNG grid. The numbers above the images show playback order. |

All layouts use the finished WebP, so the Crop, Step markers and concealed areas stay as saved. If an editable Original is missing, the preview lists its Frame number. You can still export when the finished animation is complete. If a Frame is missing or unreadable in the WebP, the export stops. Check the sequence and try again.

## Text in screenshots

Obsidian's search can't read the text inside an image. With **Recognize text in screenshots** turned on, the plugin reads the text in screenshots embedded in notes in the folders you choose, and writes it into a collapsed **Image text** section beneath each embed.

![Pasting a screenshot of an error dialog into a note in an Indexed folder: an Image text section appears beneath it with the dialog's text, and searching for the error code finds the note](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/text-in-screenshots.gif)

In Source mode, the section looks like this:

```markdown
![[QNAP – Speicherpool erstellen.webp]]

> [!image-text]- Image text
> <!-- fingerprint: 3f9a…c21e languages: deu+eng -->
> Speicherpool erstellen
```

Searching for an error message or a dialog title then finds the note that shows the screenshot. The text is part of the note, so it syncs, shows up in Git and is found by other search tools too. Recognition is off by default. Reading view hides Image text sections by default. Turn on **Show image text in Reading view** to see them. They remain searchable either way and are available in Live Preview and Source mode.

1. In **Settings → Editable Screenshots → Text in screenshots**, turn on **Recognize text in screenshots** and add your **Indexed folders**. Choose the folders containing notes. The images can be stored elsewhere.
2. With **Index on this device** enabled, run **Index embedded images** from Settings or the command palette. The preview counts the notes selected in Indexed folders. Indexing can add, update or remove image text. It can also clear stale image text from other notes embedding the same screenshots, including archived notes outside those folders. Follow progress on the settings page or in the status bar. **Stop indexing** stops after the current note.
3. From then on, a note's image text follows along: saving a screenshot in the editor, a change by another program and a new embed (for example a pasted screenshot) update the sections of the notes concerned. Ordinary typing changes nothing. When a screenshot hasn't changed, its text isn't read again, so devices that sync the same vault don't overwrite each other.

A screenshot embedded twice in one note gets one section beneath its first embed. Removing the last embed removes its section. **Remove image text from all notes** takes every section out again. The plugin updates these sections automatically. To keep your own corrections, [extract and insert the text](#reuse-text-from-a-visible-area).

### Choose what to index

Recognition reads the finished image with its crop and marks. To index just a dialog in a full-screen capture, draw a **Text recognition area** around it in the editor. You can draw several areas. The plugin reads them from top to bottom and hides their outlines in the note.

By default, the plugin reads the entire visible screenshot or Frame if you haven't drawn any areas. To skip screenshots and Frames without areas, update every device that indexes the vault, then turn on **Recognize only inside text recognition areas**. Review the proposed changes to existing notes. If you skip that step, run **Index embedded images** later.

![Expanding the Image text section of a mailbox screenshot, which lists every folder and message, then drawing a Text recognition area around the open message in the editor and saving: the section now holds only that message](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/text-recognition-areas.gif)

Recognition reads English plus a **Second language** that defaults to the language of Obsidian's interface. Supported choices are German, French, Spanish, Italian, Dutch, Portuguese, Polish, Czech, Danish, Swedish and Russian. Turn off **Index on this device** to skip background recognition and receive indexed text through sync. **Extract text** still works on request.

### Network, files and privacy

Text recognition (OCR) runs on your device. The plugin never uploads images or notes for recognition.

- **On Windows**, the plugin uses the OCR built into Windows. It starts Windows PowerShell in the background and hands it each screenshot through a pipe; PowerShell reads no files and writes none. It reads with the Windows OCR language that matches the plugin's second language, else English, else the languages of your Windows account. Add OCR languages in Windows under **Settings → Time & language → Language & region**.
- **On macOS and Linux**, and on Windows when PowerShell can't start or no Windows OCR language is installed, it uses [Tesseract](https://github.com/tesseract-ocr/tesseract) compiled to WebAssembly ([Tesseract.js](https://github.com/naptha/tesseract.js)), which is part of the plugin.

For search, Tesseract can take up to 12 closer looks at small labels, uncertain lines and filename extensions per screenshot or text recognition area. It checks possible numeric endings such as `01` against digits visible in the same area. When German is selected, it also looks for the two dots above **ä**, **ö** and **ü**. **Extract text** reads the selection as a single block and keeps uncertain words for you to review. Check the screenshot itself before using a command or error code, since similar characters can still be confused.

Windows OCR and Tesseract can give different results. When devices sync the same vault, the first device to read a screenshot writes its text. To apply improved recognition to existing screenshots, run **Index embedded images** on your preferred indexing device. You can review how many notes in the selected folders need updates before proceeding.

When Tesseract reads, the first time it reads a language on a device, it downloads that language's data (0.7–3 MB per language) from the **Language data** release in this repository ([`language-data-4.0.0-best-int`](https://github.com/Venosta-web/editable-screenshots/releases/tag/language-data-4.0.0-best-int)). It checks the file against a hash built into the plugin and keeps it on that device, outside the vault. That is the plugin's only network use. For offline use, open **Text in screenshots → Language data on this device**. Download the listed files on a connected device, transfer them without unzipping them, then choose **Import language data file** for each one. The first line names the recognition engine and the languages it will use. The latest import result and all installed Tesseract languages appear separately. Importing another language leaves your selection unchanged. Only languages needed for your current selection appear in the missing files list. For example, after importing German, you may still need English. On Windows the plugin checks Windows OCR when recognition starts. If it can’t start, the plugin uses Tesseract. The filenames link to the matching GitHub downloads. If the file can’t be read or saved, check access and free space, then choose **Retry import**.

When a screenshot or its Text recognition areas change, the plugin clears outdated generated text in notes known to embed that image, including archived notes outside the Indexed folders. It leaves a pending marker until recognition succeeds. If a note can't be cleaned up, the plugin shows a notice. Check that note for old text. Cleanup also works when recognition is off. Only notes in scope get new recognition results.

The plugin uses Obsidian's API for vault files. [Export documentation](#export-documentation) uses the desktop folder picker to check for name conflicts and write a new folder or ZIP archive in the location you select. The plugin doesn't save access to that location or use Node's filesystem API.

To keep image text current, the plugin lists the vault's notes. **Remove image text from all notes** reads every note to find its Image text sections. Indexing and removal change only generated sections. The editor can also insert captions, instructions or reviewed text and update embeds when you request it. Obsidian's automated review reports this listing as "Vault Enumeration".

## Settings

Open **Settings → Editable Screenshots**. Obsidian’s settings search also finds individual tools, shortcuts and text recognition options.

### Pasting and editing

- **Open editor after pasting an image** lets you review a draft before saving an attachment. Off by default.
- **Name images after note and heading** uses `<Note title> – <Heading>` when you save a pasted draft. With paste review off, an ordinary `Pasted image …` file gets this name when you first save an edit. Off by default.
- **Show edit button on hover** puts a pen on embedded screenshots at least 48 px on each side. Click it to open the editor. On by default.
- **Default instruction format** sets the initial layout for [captions and step instructions](#write-captions-and-step-instructions) in this vault. **Manage templates** lets you create and edit [documentation templates](#prepare-a-guide-from-a-documentation-template).

### Originals

**Folder for Originals** sets one name throughout the vault. Each edited screenshot keeps its Original in a folder beside it. The default is `_originals`. Obsidian Sync skips hidden folders whose names start with a dot. Choose a new name or one used exclusively for verified Originals. If an existing folder or file blocks the change, **Apply** shows its path.

While the plugin checks or permanently pixelates Originals, you can draft a new folder name. The draft stays available if you reopen settings during the batch. Choose **Apply** after processing finishes to use it.

- **Move existing Originals** keeps earlier marks editable. Only matching images, editing records and the frames listed in a verified sequence move. Check the list of items left in place for conflicts, incomplete edits and unrelated files.
- **Use for new screenshots only** leaves existing Originals where they are. Their marks become unavailable for editing.
- **Cancel** or Escape keeps the saved name.

If sync changes the list of folders or their counts while you decide, the plugin shows the updated list and asks again. Images under remembered Originals paths stay out of text recognition and portable exports, including files left behind by a partial move.

**Pixelation on save** controls future saves. **Secure** permanently pixelates the Original too. Moving the mark leaves the old area coarse. **Reversible** keeps the clear pixels in the Original. Redactions are permanent in either mode. New installations start with Secure. Installations with Originals from before 0.4 keep Reversible.

**Existing Originals** checks current folders and remembers previous vault paths when you change the folder name. It lists files that may still contain clear pixels, even after a restart.

The **Review** button shows how many Originals are ready for review. Choose it to see which files will change, including any in previous folders. When at least two folders are included, **Go to folder…** lists every destination, identifies previous folders and shows the number of Originals in each one. Expand a sequence to see each affected frame’s position and file name. Each frame counts once. Collapsing a folder keeps its files in the batch. Unverified edits appear separately and are skipped.

Before approving, choose **Preview screenshot** or **Preview frame** beside any listed Original in a current folder. The read-only preview shows the marks on that file. Use **Actual size** to inspect the pixels. **Next unopened preview** moves through the remaining files in list order and wraps once to earlier entries. The number in parentheses shows how many are left. Use **Previous preview** to go back and **Next preview** to retrace your steps. Each visit checks the file again. Reopening an image does not increase the count. If a preview fails, choose **Retry preview** or **Back to review**. If another preview follows, **Continue to next preview** keeps your place in the pass. The failed file stays included and needs a retry. A confirmed change still blocks approval until a fresh review. **Back to review** keeps your search, folder choices and place in the list. Opening a preview never saves or approves changes.

If pixelation extends outside the saved crop, choose **Show full image** to check it. This read-only view also reveals content hidden by the crop. Pixelation and redactions stay in place. A dashed line marks the saved crop. Choose **Show saved crop** to switch back. Both views count as one opened preview. Regular previews start with the saved crop. You can also choose **Show full image** beside approval to open that file directly in full.

Beside approval, the bold total counts all included Originals. Outstanding checks appear next to that total, above the number of previews opened. Even when all previews have opened, a cropped image can still need a full-image check. Opening an image never certifies that its marks cover the right areas.

The preview counter inside the viewer tracks your current pass through the list. A pass can include both stills and frames from different screenshots. The frame number in the title always refers to the named screenshot. **Last preview** marks its end. Previous and Next stay in place and are disabled at the corresponding end. Back in the review, the bold count beside approval covers **all included Originals**. For example, if one Original is in a previous folder, opening all 92 available previews shows 92 of 93 Originals in the review.

For 10 or more Originals, **Find a filename** jumps to a screenshot or frame and opens its folder. Press **Enter** for the next match or **Shift+Enter** for the previous one. Use the screenshot path or the path shown under Originals to distinguish files with the same name. For example, `Guides/Welcome.png` and `Guides/_originals/Welcome.png` find the same row. The full batch stays included even when nothing matches.

When you find a frame or return to its preview button, the row shows the parent screenshot name alongside the frame number and file path. To reach the review summary, choose **Skip to summary** or press **Alt+End** (**Option+End** on macOS) from Find or the file list. This moves focus without approving anything. Press **Tab** to reach the next recovery action or the safe exit.

Previous folders are included by default. Clear **Include** to defer a previous folder for this batch. The label shows how many Originals would remain selected. After you clear the box it reads **Deferred**. Check the box to include the folder again. The review lists previous-folder Originals without previews separately from previews that failed to open. The reminder beside approval points to the checkboxes when you can leave those Originals unchanged.

If an included preview fails or a previous folder has no previews, approval stays disabled. Retry the failed preview, defer the affected Originals together, or explicitly allow pixelation for the Originals with unavailable previews. The progress line counts opened previews against all selected Originals. **Left to preview** counts only available previews you haven’t opened. For example, with 20 selected and 17 in previous folders, you can open three. Failed previews stay in the selected total. Failed previews and previous-folder Originals are listed separately. If every included preview failed or is unavailable, the review shows just those warnings in place of preview progress.

Checking **Allow permanent pixelation** keeps the affected Originals selected. Only the permanent approval button starts processing. The confirmation row shows the full selected count and how many have no available preview. **If you defer** explains the separate choice to leave those files unchanged. Beside **Defer**, you can see which additional frame would be skipped with its sequence, how many Originals would stay unchanged and how many would remain for approval. This stays visible while you scroll through **Affected files**. Open the list to see exactly which paths need permission and which additional frames would be deferred to keep each sequence together. If one frame fails in a two-frame sequence and a previous folder contains one Original, permission covers two Originals. With four Originals selected, **Defer sequence** leaves two selected. Deferring the two frames and the previous-folder Original together leaves one. In a long list, **Find in affected files** jumps to a filename or path. Use **Enter** or **Shift+Enter** to move between matches. Searching leaves the list and permission unchanged. Choose **Back to all Originals** on short windows to return to the full list with its original search. Changing the batch or the set of failures resets this choice. You still need to approve the full count separately.

Choose **Defer** beside a screenshot or sequence in the list, or choose **Defer screenshot** or **Defer sequence** inside the preview. You’ll return to the review with focus on **Include again**. Deferring a sequence excludes every affected frame and keeps the shared edit record intact. Each Defer button shows how many Originals would remain selected. The approval count updates immediately. **Include again** restores the whole screenshot and its preview status. You can’t approve an empty batch. Deferred files stay listed in the result for a later review.

Find keeps your query and counts deferred matches separately. Choose **Go to deferred** to focus the matching **Include again** button or previous-folder checkbox. If several files match, choose a path from the menu. Jumping there leaves the selection unchanged. Find and the focused control both show how many Originals the folder or sequence will restore, even when only one file matches. When filenames repeat, match the full Original path in Find to the path beside **Include again**. When you choose **Include again** for the missing match, focus returns to its preview button or sequence heading. If you defer the selected file’s folder and another file matches, Find shows both paths. **Preview match** opens the highlighted file when a preview is available. For a match in a previous folder, Find shows **Previous folder · No preview** and the exact path. Including the folder again restores the previous match unless you navigated to a different match. Changing folders also preserves which folders and sequences you expanded.

The editor can’t show marks left in a previous Originals folder. **Show in folder** locates the files, but the file manager can’t verify which areas the marks cover. If you’re unsure, keep the folders private. Deferred Originals stay in the report for a later review. Choose **Not now** to defer the whole batch.

The confirmation button shows how many Originals will be permanently pixelated. **Not now** or Escape leaves the files unchanged. If you switched to Secure, that choice still applies to future saves.

The progress bar counts Originals checked before confirmation and Originals processed afterward. Each affected frame counts once. Processing includes failed attempts. During pixelation, expand the folder list to check the approved counts and previous locations. You can close settings and reopen them to check progress while Obsidian stays open.

When processing finishes, the result receives focus if you’re still in the batch controls. If you’ve moved to search or another setting, focus stays there and the plugin announces the result and outstanding counts.

**Last burn-in** shows how many approved Originals the plugin could verify as permanently pixelated. For example, **3 of 4 approved Originals** means one of those four still needs checking. An edit skipped before confirmation is outside that total. Expand **Completed files** to see the paths.

The plugin reads back each image before updating the edit record. If it detects that sync replaced a frame, that frame stays pending. A failed verification can still mean the image changed. Check the image and edit record before retrying. If both the preview and the write failed, retry the preview or grant permission again.

After a batch, **Next review** explains which Originals the new scan found when previously deferred or additional files are present. For example, seven unverified Originals and three previously deferred ones give **Review 10 Originals**. Only files found by the new scan count toward that button.

**Still to check** gives separate counts for Originals and edits directly below the result. One edit can cover several Originals. For example, if one sequence record changed after approval and one edit was skipped beforehand, the summary shows how many approved Originals the changed record left unverified. The skipped edit was outside the approved count.

The plugin checks the folders again automatically. If **Review** is available, you can inspect the current files immediately. When the same frame has moved since approval, the retry dialog shows its current position first and the earlier position alongside it. For example, **Frame 2 · Previously frame 3** opens frame 2. A fresh **Rescan folders** starts a new review without the old positions.

Keep affected folders private until you’ve checked the outstanding files. Each problem lists its remedy first. In a mixed report, **Check now** pairs each available frame preview with its current and approved positions. Open **File details** to copy the shared edit record and frame paths or locate the record in your vault. If any frame’s position is uncertain, its paths and instructions stay expanded. For other repeated problems, expand the count below the first file. For a newer edit format, check for a plugin update. For a missing image or frame, compare the edit record with the expected filename when shown and let sync finish.

If a file changed, you can also open its preview from the report. Cancelling with **Not now** ends the review and resets its exclusions.

For a matching file with a preview, press **Tab** from Find and choose **Preview match**. Enter and Shift+Enter in the search field cycle through matches. Expand **File details** beside a changed edit record to copy its path or find it in your vault. Searching for the record opens its details automatically.

The count of **previews opened in this review** starts at zero each time you open a new confirmation. Previews you opened in the report don’t carry over. Each file counts once, including crops. If a recheck removes a file from the opened count, expand **Preview failed** or **Changed · rescan** beside the file to see why. Check the coverage yourself before approving.

**A failed preview leaves the Original in the batch and blocks approval until you choose how to proceed.** If you explicitly include it and approve, the plugin will try to pixelate that file. Check access, let sync finish and press **Space** on the focused **Retry preview** button. This keeps your search, progress and exclusions. To leave the file out, choose **Defer screenshot** or **Defer sequence** in the same dialog. Continuing to the next preview keeps the file included. Back in the review, the warning names the screenshot and, for a sequence, the frame number and filename. With several failed previews, the warning identifies the first outstanding failure even when focus is on another file. Choose **Retry frame 2** for the second frame, for example, or **Retry screenshot** for a still. This opens the named file even when its folder is collapsed or Find highlights a different file. Closing the preview returns focus to that file and keeps the original Find match. If the same file fails again, the review explains how to leave and rescan. A confirmed change always takes priority.

**Changed since the last approval** explains why a file needs another look. If a preview detects a change during the current review, **Approval blocked** applies to the whole batch. Reopening the file or changing folder exclusions cannot unlock the old review. Choose **End review and go to Rescan** in the preview or the review. This resets exclusions and focuses **Rescan folders**. The previous report stays available so you can copy paths and check historical frame positions before starting the scan. A successful rescan enables a fresh review. For a temporary preview failure, try **Retry preview** first. If that fails, **Not now** also takes you to **Rescan folders**.

**Preview after rescan** lists affected files that are still pending in the current Originals folders. The new review uses fresh frame positions and starts with previous folders included again. The report lists returning Originals from current and previous folders separately. **Included again** appears beside each returning screenshot or frame, including those in previous folders. You see the same reminders if you choose **Review** directly after a batch. The approval summary counts returning Originals together and identifies unavailable previews. Only exact paths still in the review count. Open a preview to defer the screenshot or its entire sequence again. Marks from previous folders have no preview.

If the previous selection consisted only of whole previous folders and their paths still match exactly, choose **Defer 2 folders again** to restore those exclusions in one step. The button shows the number of folders and Originals it will remove from this review. You can still change individual checkboxes. Check the updated total before approving. If paths have changed, use the checkboxes to choose the folders again.

When several screenshots have changed edit records, the report groups the explanation and keeps each preview visible. Expand **File details** beside a screenshot to copy the Original or edit record path or to locate the record in your vault.

To edit, right-click the named screenshot in Obsidian’s file explorer and choose **Edit screenshot**. Alternatively, place the cursor on the embedded image and run **Edit screenshot** from the command palette. In the filmstrip, use the current positions to verify that pixelation covers exactly what you want to hide.

If a sequence was reordered, each filename shows its position **Now** and **At approval**. For example, a file approved as frame 1 may now be frame 4. Check frame 4 in the editor. If the current position is unverified, keep the folder private and rescan before retrying.

**Show in folder**, where available, reveals the changed file in your file manager from either the result or the retry dialog. **Copy path** copies the displayed path relative to the vault. If automatic copying fails, focus the read-only path field to select the full path, then press **Ctrl+C** (**⌘+C** on Mac). Copy any paths you need before rescanning.

If every target becomes unavailable before confirmation, the plugin leaves all Originals unchanged. Keep those folders private, check the listed files and choose **Rescan folders**.

**Rescan folders** replaces the result with a fresh list of unresolved files without changing any of them. It works even when only unverified edits remain. The result stays in memory for this session. After a restart, the plugin checks the folders again.

Check any folders moved outside the plugin or left behind before this version separately. The check cannot discover those paths or remove copies in backups or earlier versions.

### Defaults for new marks

Preview the size and colours of **Step markers**, **Highlights** and **Arrows** as you change them. Each reset arrow restores one colour. Existing marks keep their styles. Right-click a placed mark in the editor to change it.

### Text and shortcuts

- **Text in screenshots** groups [search setup](#text-in-screenshots), recognition options and [offline language data](#network-files-and-privacy). You can show or remove existing Image text sections even while recognition is off. If indexing is interrupted, check that the notes and images are available, then choose **Index embedded images** again. The plugin reports a failed screenshot count only when it has measured one.
- **Index now** shows when the plugin is checking notes, reading images or stopping after the current note. The result counts selected notes updated and any other notes where stale image text was cleared. A shared note counts once. Expand **Other notes cleaned** to see those paths for this session. They stay out of notifications. If cleanup failed, expand **Notes to check** to see those paths. During this session, a retry keeps each warning until the plugin can verify that the stale text is gone, even if the indexed folders are already up to date. Cancelling before indexing starts keeps the earlier result.
- If an image fails, open **Text in screenshots → Index now → Affected images**. **Copy path** copies its vault path. If access to the clipboard is denied, use the selected path field and press **Ctrl+C** (**⌘+C** on Mac). File paths stay out of notifications.
- **Remove from all notes** checks the whole vault, including notes outside indexed folders, even if recognition is off. During indexing, choose **Stop and review** to finish the current note first. Expand **Affected notes** to inspect the paths before confirming. If the list changes, **Now included** and **No longer included** show the differences. **Now included** shows the first three new paths. Expand the remaining count for more. Short lists of excluded notes open automatically when there are at most three additions. **Cancel** stays focused. Expand **All affected notes** to see the complete current list before confirming again, even if the total stays the same. Cancelling removes nothing. Local indexing waits during review. Later indexing can recreate image text.
- During removal, settings and the status bar show the note being processed. For example, **Processing note 8 of 42** means work on the eighth note has started. **Last removal** counts confirmed changes and stays in settings for this session. If removal stops partway through, open **Text in screenshots → Remove image text → Notes to check**. **Write unconfirmed** means the note may already have changed. **Not started** identifies notes the plugin hadn’t reached. Use **Copy path** or the keyboard fallback above to locate each note, check write access and try again. A successful retry clears the list. Notifications never include note paths.
- Under **Shortcuts in the editor**, [change tool shortcuts](#tools-and-shortcuts) on this device. Use Obsidian’s **Hotkeys** settings for command palette actions. The page groups keys by tools, image, filmstrip and history. On the image, Delete or Backspace removes the selected mark. With a thumbnail focused, the same keys remove the frame. Use the style menu to resize a step marker. The Text recognition area shortcut requires recognition to be on.

The interface follows Obsidian’s language, with German and English available.

## Limits

- A rename outside Obsidian is only recognised when the image's bytes are unchanged. A tool that re-encodes the image breaks the match, and the image counts as changed in another program.
- Screenshots saved before 0.4 have no fingerprint yet. Until they are saved again, they can't be found after an outside rename, and changes made to them in another program aren't detected.
- A Screenshot sequence plays on its own; readers can't pause it or step through it.
- An image edited before it had an Original, for example one marked up in another tool, becomes its own Original the first time you open it. Its old marks can't be moved.
