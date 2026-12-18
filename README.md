# Editable Screenshots

Annotate screenshots in Obsidian and edit the marks any time. Move a step marker, widen a crop or swap in a fresh capture without redrawing the arrows.

Turn step markers into Markdown instructions, redact secrets before anything reaches your vault, search the text inside screenshots and share a finished guide as a folder or ZIP. Notes embed ordinary PNG, JPEG or WebP images, so readers see every mark without the plugin.

[Install](#install) · [Make your first guide](#make-your-first-guide) · [Permissions and privacy](#permissions-and-privacy) · [Full guide](docs/guide.md)

![Editing a screenshot in a note. Deleting the first marker renumbers the steps. Moving a highlight, pixelating addresses and cropping the image update the note on save.](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/demo.gif)

## Features

### Edit marks later

Step markers, highlights, arrows, text labels, magnifiers, spotlights and pixelation stay editable after you save. The plugin keeps the **Original** and its marks in a folder beside the image, so you can reopen it next month, delete a step and watch the others renumber. Copy marks between screenshots or save a layout as a preset. → [Tools and shortcuts](docs/guide.md#tools-and-shortcuts)

### Redact before saving

With **Open editor after pasting an image** on, a pasted screenshot opens as a draft and reaches the vault only when you save. **Redact** covers passwords and account numbers with solid colour and burns that into the Original too, so moving the mark later never uncovers the secret. **Secure** pixelation, the default, does the same for pixelated areas. → [Redact sensitive information](docs/guide.md#redact-sensitive-information)

![The editor on a made-up admin page: black Redactions cover the API key and webhook secret, two step markers point at the buttons, and a banner warns that saving permanently redacts these areas in the image and its Original](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/redact.png)

### Write step instructions

Describe each step marker as you place it. **Instructions** turns them into numbered steps, a checklist or a configuration table below the image, numbered to match. Start from an installation, configuration or troubleshooting template, or one of your own. → [Write captions and step instructions](docs/guide.md#write-captions-and-step-instructions)

![The editor on a screenshot of the plugin's Pasting settings with a step marker beside each switch. The Instructions panel holds a caption, a description for each step and the Markdown preview of the numbered steps](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/instructions.png)

### Keep guides current

When the software changes, **Replace screenshot** brings in a new capture and lines the existing marks up with it. The **Screenshots** sidebar finds outdated, unused or changed screenshots in a note, folder or the whole vault. Record review dates, keep a named version before an update and compare two captures side by side. → [Replace a screenshot](docs/guide.md#replace-a-screenshot) · [Browse screenshots](docs/guide.md#browse-screenshots)

![A guide note with a redacted screenshot beside the Screenshots sidebar, which lists the note's four screenshots with their embeds, review dates and one marked outdated](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/sidebar.png)

### Screenshot sequences

Combine several screenshots into one animated WebP that plays in the note, on GitHub and in exports, with step numbers counted across Frames. Every Frame stays editable. → [Screenshot sequences](docs/guide.md#screenshot-sequences)

![Opening the first of three screenshots in a note, adding the other two as Frames with Add Frame, dragging the last Frame forward in the filmstrip so the step numbers follow, and saving: the embed in the note plays the Frames in a loop](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/sequence.gif)

### Search screenshot text

Turn on **Recognize text in screenshots** and Obsidian's search finds error messages and dialog titles inside images. The text goes into a collapsed **Image text** section beneath each embed, read on your device. Draw a text recognition area to index only the part that matters, or **Extract text** to copy a command from a screenshot. Off by default. → [Text in screenshots](docs/guide.md#text-in-screenshots)

![Pasting a screenshot of an error dialog into a note in an Indexed folder: an Image text section appears beneath it with the dialog's text, and searching for the error code finds the note](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/text-in-screenshots.gif)

### Export a guide

**Export documentation** writes the note and its finished images to a folder or ZIP outside the vault, with relative links that work without Obsidian. A review first lists missing files, reversible pixelation and outdated screenshots. Originals, editing data and named versions stay behind. For print, show each sequence as separate images or a contact sheet. → [Export documentation](docs/guide.md#export-documentation)

![Review before export for the guide Help desk setup: a privacy reminder, one screenshot marked outdated with a link to its line, and the Original and editing file left out of the copy](https://raw.githubusercontent.com/Venosta-web/editable-screenshots/main/docs/export-review.png)

## Install

Requires **Obsidian 1.13 or later on desktop**. The editor supports PNG, JPEG and WebP.

In Obsidian, open **Settings → Community plugins → Browse**, search for **Editable Screenshots**, then install and enable it. Or open it in the [community plugin directory](https://community.obsidian.md/plugins/editable-screenshots).

> **Shared or synced vault?** Update to **0.8 or later** on every device that edits screenshots before saving new kinds of marks. Versions through 0.7.4 can silently discard marks they don't understand. Devices that only view notes can keep their version. → [Upgrading a shared vault](docs/guide.md#upgrading-a-shared-vault)

## Make your first guide

Try documenting the two paste options in the plugin's own settings.

1. Take a screenshot of **Settings → Editable Screenshots → Pasting**. Paste it on its own line in a new note named `Setup`.
2. If the editor didn't open automatically, right-click the image and choose **Edit screenshot**. Choose **Step marker** and click each switch in order.
3. Open **Instructions** and choose **Numbered instructions**. For the first step, write "Turn on **Open editor after pasting an image**." For the second, write "Turn on **Name images after note and heading**."
4. Check the Markdown preview and choose **Save and insert instructions**. The text below the image is yours to edit.
5. Run **Export documentation** from the command palette. Select **ZIP archive**, then **Review before export**. Check the report, click **Choose destination…** and pick a folder outside the vault.

Extract `Setup.zip` and open `Setup.md` beside its `images/` folder. The editable Originals stay in your vault.

## Permissions and privacy

Images and notes never leave your device. Obsidian's automated review lists what the plugin is able to do. Here is why it needs each item:

| Review item | Why |
| --- | --- |
| Vault read and write | Saves edited screenshots and their Originals, writes Image text sections and inserts instructions or text when you ask. |
| Vault enumeration | Lists notes to keep Image text current, show where a screenshot is used, fill the Screenshots sidebar and check exports. |
| Shell execution | **Windows only:** starts Windows PowerShell to use the OCR built into Windows. Images go through a pipe as base64; PowerShell reads and writes no files. |
| Network requests | Downloads Tesseract language data once per language (0.7–3 MB) from this repository's [Language data release](https://github.com/Venosta-web/editable-screenshots/releases/tag/language-data-4.0.0-best-int) and checks it against a built-in hash. This is the only network use. |
| WebAssembly | [Tesseract.js](https://github.com/naptha/tesseract.js), bundled, reads text on macOS and Linux, and on Windows without OCR languages. |
| Clipboard | Pastes screenshots into the editor, copies marks between screenshots and copies extracted text. |

Export writes only to the folder you pick and keeps no access to it. With **Reversible** pixelation, the Original keeps the clear pixels; don't share the Originals folder anywhere you wouldn't share the unpixelated screenshot. → [Network, files and privacy](docs/guide.md#network-files-and-privacy)

## Documentation

The [full guide](docs/guide.md) covers every tool, shortcut, setting and limit:

- [How it works](docs/guide.md#how-it-works): Originals, fingerprints, renames and copies
- [Tools and shortcuts](docs/guide.md#tools-and-shortcuts), [step numbering](docs/guide.md#number-and-reorder-steps) and [documentation templates](docs/guide.md#prepare-a-guide-from-a-documentation-template)
- [Review a guide](docs/guide.md#review-a-guide), [named versions](docs/guide.md#keep-a-named-version) and [comparisons](docs/guide.md#compare-two-screenshots)
- [Print a guide or prepare a PDF](docs/guide.md#print-a-guide-or-prepare-a-pdf)
- [Settings](docs/guide.md#settings) and [Limits](docs/guide.md#limits)

The interface follows Obsidian's language: German or English. Release notes are on the [Releases page](https://github.com/Venosta-web/editable-screenshots/releases).

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/Venosta-web/editable-screenshots/issues). See [CONTRIBUTING.md](CONTRIBUTING.md) to build the plugin, run the tests and benchmarks, or cut a release.

## License

MIT

ZIP export bundles [zip.js](https://github.com/gildas-lormeau/zip.js) (BSD 3-Clause License).

Text recognition bundles [Tesseract.js](https://github.com/naptha/tesseract.js) and [Tesseract.js-core](https://github.com/naptha/tesseract.js-core) (Apache License 2.0), and its Language data release holds language data from [tessdata](https://github.com/tesseract-ocr/tessdata_best) (Apache License 2.0).
