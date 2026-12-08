# Editable Screenshots

Mark up screenshots in Obsidian with **step markers**, **highlights**, **arrows** and **pixelation**, and crop them. The marks stay editable: open the image again later to move, delete or renumber a mark, or widen the crop, without taking the screenshot again.

The note embeds an ordinary image with the marks drawn in, so it looks the same on GitHub, in exports and on devices without the plugin.

![Clicking the pen on an embedded screenshot, deleting step marker 1 so the others renumber, moving a highlight, deleting an arrow and saving: the embed in the note updates at once](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/demo.gif)

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **Editable Screenshots**, then install and enable it. It is also listed in the [community plugin directory](https://community.obsidian.md/plugins/editable-screenshots).

Requires Obsidian 1.13 or later, on desktop.

## How it works

When you save an edited screenshot for the first time, the plugin keeps two files in a folder beside the image:

- the **Original**: the image as it was before any mark or crop
- a JSON file with the crop, the marks and a **fingerprint** of the saved image

Both carry the image's name. Renaming the image in Obsidian renames them as well. Deleting it moves them to the trash Obsidian is set to use (**Files and links → Deleted files**). Removing every mark and the crop turns the Original back into the embedded image and deletes both files.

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

| Tool | Shortcut in the editor |
| --- | --- |
| Highlight | Ctrl/Cmd+R |
| Step marker | Ctrl/Cmd+I |
| Arrow | Ctrl/Cmd+L |
| Pixelate | Ctrl/Cmd+B |
| Crop | Ctrl/Cmd+Shift+X |
| Undo | Ctrl/Cmd+Z |
| Redo | Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y |
| Save and close | Ctrl/Cmd+S or Enter |
| Select the next or previous mark | Tab, Shift+Tab |
| Move the selected mark | Arrow keys (with Shift: further) |
| Resize the selected mark, or move an arrow's tip | Alt/Option+arrow keys |
| Place a mark with the current tool | Space |
| Delete the selected mark | Delete or Backspace |
| Back to Select, or close | Esc |
| Size and colour of the selected step marker | Shift+F10 or the Menu key |

Step markers are numbered in the order you place them. Deleting one closes the gap. Each step marker keeps its own size (Small, Medium or Large) and colours. Right-click a step marker to change them, apply them to all step markers, or use them for new ones. Right-click the **Step marker** button to choose the size and colours of the markers you place next; the dot on the button shows them. A mark outside the crop is kept and comes back when you widen the crop.

While the editor holds changes that aren't saved, **Unsaved changes** shows beside its title. Closing it then, with Cancel, the ✕, a click beside it or Esc in Select, asks whether to save, discard the changes or keep editing.

PNG, JPEG and WebP images are supported.

## Settings

- **Folder for Originals**: the name of the folder created beside each edited image. The default is `_originals`. A name starting with a dot, such as `.original`, hides the folder in Obsidian, but **Obsidian Sync doesn't sync hidden folders**, so the marks wouldn't be editable on your other devices. When you change the name, the plugin offers to move the Originals you already have.
- **Pixelation**: **Secure** burns pixelation into the Original as well, so the hidden data is kept nowhere. A pixelation can still be moved, but the area it covered stays coarse. **Reversible** keeps the clear pixels in the Original, so a pixelation can be removed without a trace. New installations start with Secure; installations that already had Originals before 0.4 keep Reversible. Switching to Secure offers to burn in the pixelation of existing Originals, which can't be undone. The editor's Pixelate hint says which mode is on, and the status line says so when moving or deleting a burned-in pixelation leaves its area coarse.
- **Show edit button on hover**: a pen appears on an embedded screenshot under the pointer and opens the editor. On by default. Screenshots smaller than 48 px on a side don't get one.
- **Open editor after pasting an image**: pasting a single image into a note saves it as an attachment and opens the editor. Off by default.
- **Name images after note and heading**: pasted images are named `<Note title> – <Heading>` after the nearest heading above them, instead of `Pasted image …`. Off by default.
- **Step markers**: size, colour, and the colour of the number and outline, for step markers placed from now on. Markers already placed keep theirs. Step numbers use your theme's interface font.
- **Highlights and arrows**: their colour.

The interface follows Obsidian's language: German or English.

## Limits

- A rename outside Obsidian is only recognised when the image's bytes are unchanged. A tool that re-encodes the image breaks the match, and the image counts as changed in another program.
- Screenshots saved before 0.4 have no fingerprint yet. Until they are saved again, they can't be found after an outside rename, and changes made to them in another program aren't detected.
- An image edited before it had an Original, for example one marked up in another tool, becomes its own Original the first time you open it. Its old marks can't be moved.

## Development

```sh
npm install
npm test          # unit tests for marks, file names and paths
npm run build     # type-check and write main.js
npm run dev       # rebuild on change
```

Copy `main.js`, `manifest.json` and `styles.css` to `<vault>/.obsidian/plugins/editable-screenshots/` to try it.

## Releasing

1. On a branch, run `npm version <x.y.z> --no-git-tag-version`. It updates `package.json`, `manifest.json` and `versions.json`. Commit, open a PR, merge it.
2. Tag the merge commit on `main` and push the tag: `git tag <x.y.z> && git push origin <x.y.z>` (no `v` prefix: Obsidian looks the release up by the bare version).
3. The release workflow builds the plugin and publishes the GitHub release with `main.js`, `manifest.json` and `styles.css` attached and generated notes. Edit highlights into the notes afterwards if you like.

The release workflow refuses a tag that doesn't match the version in `manifest.json`, `package.json` and `versions.json`. Once it has published, it checks the result. The **Release check** workflow runs the same check (`scripts/check-release.sh`) daily and whenever a release is created, edited or deleted. It fails if the release for the `manifest.json` version is missing, duplicated, not Latest, or lacks its files. Run it locally with `scripts/check-release.sh Venosta-web/editable-screenshots`.

Never create the release by hand in GitHub's "Draft a new release" form: that makes a second release for the tag without the files, and Obsidian reports the files as missing.

## License

MIT
