# Editable Screenshots

Mark up screenshots in Obsidian with **step markers**, **highlights**, **arrows** and **pixelation**, and crop them. The marks stay editable: open the image again later to move, delete or renumber a mark, or widen the crop, without taking the screenshot again.

The note embeds an ordinary image with the marks drawn in, so it looks the same on GitHub, in exports and on devices without the plugin.

## How it works

When you save an edited screenshot for the first time, the plugin keeps two files in a folder beside the image:

- the **Original**: the image as it was before any mark or crop
- a JSON file with the crop and the marks

Both carry the image's name. Renaming or deleting the image in Obsidian renames or deletes them as well. Removing every mark and the crop turns the Original back into the embedded image and deletes both files.

> [!WARNING]
> Pixelation only hides data in the embedded image. **The Original still shows it.** Don't share, publish or sync the folder of Originals anywhere you wouldn't put the unpixelated screenshot.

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
| Save and close | Ctrl/Cmd+S or Enter |
| Delete the selected mark | Delete or Backspace |
| Back to Select, or close | Esc |

Step markers are numbered in the order you place them. Deleting one closes the gap. A mark outside the crop is kept and comes back when you widen the crop.

PNG, JPEG and WebP images are supported.

## Settings

- **Folder for Originals**: the name of the folder created beside each edited image. The default is `_originals`. A name starting with a dot, such as `.original`, hides the folder in Obsidian, but **Obsidian Sync doesn't sync hidden folders**, so the marks wouldn't be editable on your other devices. When you change the name, the plugin offers to move the Originals you already have.
- **Show edit button on hover**: a pen appears on an embedded screenshot under the pointer and opens the editor. On by default. Screenshots smaller than 48 px on a side don't get one.
- **Open editor after pasting an image**: pasting a single image into a note saves it as an attachment and opens the editor. Off by default.
- **Name images after note and heading**: pasted images are named `<Note title> – <Heading>` after the nearest heading above them, instead of `Pasted image …`. Off by default.
- **Colours** of highlights and arrows, step markers, and step marker numbers. Step numbers use your theme's interface font.

The interface follows Obsidian's language: German or English.

## Limits

- Desktop only.
- If you rename or delete an image outside Obsidian, its Original and JSON stay behind.
- An image edited before it had an Original, for example one marked up in another tool, becomes its own Original the first time you open it. Its old marks can't be moved.

## Development

```sh
npm install
npm test          # unit tests for marks, file names and paths
npm run build     # type-check and write main.js
npm run dev       # rebuild on change
```

Copy `main.js`, `manifest.json` and `styles.css` to `<vault>/.obsidian/plugins/editable-screenshots/` to try it.

To release, run `npm version <x.y.z>` and push the tag. The release workflow builds the plugin and attaches the three files to a draft GitHub release.

## License

MIT
