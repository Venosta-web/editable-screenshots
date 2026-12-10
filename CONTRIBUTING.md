# Contributing to Editable Screenshots

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Reporting a bug or asking for a feature

Open an [issue](https://github.com/Venosta-web/editable-screenshots/issues). For a bug, please include:

- your Obsidian version and operating system, plus the plugin version;
- what you did, what you expected, and what happened instead;
- the screenshot file type (PNG, JPEG or WebP), and an image if you can share one;
- any errors from the developer console (Ctrl/Cmd+Shift+I → Console).

Please don't attach screenshots that show private information. The plugin's pixelation is fine for hiding it.

## Setting up

You need Node.js 22 and a desktop Obsidian 1.13 or later. The plugin is desktop only.

```sh
npm install
npm run dev       # rebuild main.js on change
```

To try your build, use a test vault, not your real one. Symlink or copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/editable-screenshots/`, then reload the plugin.

## Before you open a pull request

Run what CI runs:

```sh
npm run lint
npm test          # vitest, tests/ folder
npm run build     # type-check and production build
```

- **Tests.** Put logic that doesn't need Obsidian (marks, file names, fingerprints, rendering) in plain modules under `src/` and cover it with a test in `tests/`. Bug fixes should come with a test that failed before the fix.
- **Text in the UI.** Every string the user sees goes through `src/i18n.ts`, with an English and a German entry. If you don't speak German, add the English and say so in the PR, and it will be translated.
- **Words.** [CONTEXT.md](CONTEXT.md) is the glossary: Screenshot, Original, Fingerprint, Outside edit and so on. Use those terms in code, UI text and PRs, and update the glossary if you introduce or change a concept.
- **Decisions.** Significant, hard-to-reverse choices are recorded in [docs/adr/](docs/adr/). Read the relevant ones before changing that area. If your change reverses one or makes a new choice of that kind, add an ADR using the next number.
- **Users' files.** The plugin rewrites images in people's vaults. Changes that touch saving, Originals or pixelation must never lose a user's image or leave clear pixels behind where Secure pixelation promised none (see ADR 0003).
- **Don't commit `main.js`.** CI and the release workflow build it.

## OCR quality benchmark

After installing dependencies, run the benchmark before and after a recognition change and compare the rows.

```sh
npm run benchmark:ocr
```

The command runs offline. It uses the plugin's bundled Tesseract worker and WebAssembly core, with the same pixel
preparation, scaling, layout modes, and confidence filter. It loads the pinned English and German Language data
from the installed packages and verifies it against the plugin's release hashes.

The synthetic Screenshots and their expected text are listed in
[quality-cases.json](tests/fixtures/ocr/quality-cases.json). Word recall matches complete words case-insensitively,
keeps accents, and credits each expected occurrence at most once. A junk line contains no expected word and has more
than half of its non-whitespace characters in symbols or fragments of at most two characters. Both metrics score the
text after the plugin's filters for uncertain words and noise lines (ADR 0016). Total recall divides the sum of matched
words by the sum of expected words.
The accented count is the same word recall for the expected words with letters beyond A to Z, such as umlauts.

Each Screenshot is read with its languages in the plugin's reading order. Add `--second deu` to read every
Screenshot as a user with German as the second language would, so English Screenshots are checked in that order too.

For a closer look at a case, run `npm run benchmark:ocr -- --only checklist --save`. This writes its recognized text
and prepared image under the ignored `ocr-benchmark/out/` directory. The checked-in PNGs are ready to use.
To regenerate fixture images deliberately, render their synthetic HTML sources with
`node scripts/render-ocr-scenes.mjs --quality`, then copy the updated PNGs and expected text back into `tests/fixtures/ocr/`.
The renderer requires Chrome or Edge.

### Baseline

Tesseract.js 7.0.0 with Recognition version 5: each Screenshot read with the sparse-text and the automatic layout,
keeping the reading with more text (ADR 0017). Version 4 read with the automatic layout alone and found 95.8%
(339/354), 23/26 accented words.

| Screenshot | Word recall | Accented | Junk lines |
| --- | ---: | ---: | ---: |
| German dialog | 93.3% (14/15) | 9/10 | 0 |
| German cropped dialog | 88.9% (24/27) | 1/1 | 0 |
| German dark settings | 100.0% (43/43) | 3/3 | 0 |
| German drive properties | 100.0% (59/59) | 12/12 | 0 |
| Full window with navigation tree | 95.9% (94/98) | 0/0 | 1 |
| Dark settings | 100.0% (82/82) | 0/0 | 0 |
| Phone browser crop | 100.0% (4/4) | 0/0 | 0 |
| Checklist with icons | 100.0% (26/26) | 0/0 | 0 |
| **Total** | **97.7% (346/354)** | **25/26** | **1** |

To measure one layout mode alone, add `--psm <mode>`, such as `--psm 3` for automatic or `--psm 11` for sparse text.

## Pull requests

- Branch from `main` and keep one change per PR.
- Describe what changed and why from the user's side, and how you tested it. Add a short clip or screenshot for anything visible.
- CI (lint, tests, build) must pass before merging.

## Releases

Releases are cut by the maintainer, as described in [README → Releasing](README.md#releasing). Contributors don't need to bump versions.

## License

By contributing you agree that your work is released under the project's [MIT License](LICENSE).
