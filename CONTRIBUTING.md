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

For planned work on IT guides, the [roadmap](docs/it-documentation-roadmap.md) links to the agreed
workflows, suggested issues and acceptance checks. The [README](README.md) describes the current release.

Run what CI runs:

```sh
npm run lint
npm test                     # vitest, tests/ folder
npm run test:redaction       # decode every test write in headless Chrome or Edge (CHROME_PATH)
npm run benchmark:ocr:limits  # one process per dense Screenshot
npm run build                # type-check and production build
```

- **Tests.** Put logic that doesn't need Obsidian (marks, file names, fingerprints, rendering) in plain modules under `src/` and cover it with a test in `tests/`. Bug fixes should come with a test that failed before the fix. For each new mark type, add an example with its geometry and style to the preset round trip in `tests/annotationPresets.test.ts`.
- **Text in the UI.** Every string the user sees goes through `src/i18n.ts`, with an English and a German entry. If you don't speak German, add the English and say so in the PR, and it will be translated.
- **Words.** [CONTEXT.md](CONTEXT.md) is the glossary: Screenshot, Original, Fingerprint, Outside edit and so on. Use those terms in code, UI text and PRs, and update the glossary if you introduce or change a concept.
- **Decisions.** Significant, hard-to-reverse choices are recorded in [docs/adr/](docs/adr/). Read the relevant ones before changing that area. If your change reverses one or makes a new choice of that kind, add an ADR using the next number.
- **Users' files.** The plugin rewrites images in people's vaults. Changes that touch saving, Originals or pixelation must never lose a user's image or leave clear pixels behind where Secure pixelation promised none (see ADR 0003).
- **Don't commit `main.js`.** CI and the release workflow build it.

## Collection benchmark

Use `npm run fixture:vault` to generate a disposable collection of 1,500 synthetic Screenshots.
On Linux, set `OBSIDIAN_PATH` to the installed Obsidian executable and run `npm run benchmark:vault`
to measure the Screenshots sidebar while drawing and undoing highlights in the editor. The runner
creates a separate profile and vault.
See the [vault benchmark](docs/vault-benchmark.md) for the expected findings, measurement method and
results. With the same executable, run `npm run test:sidebar` to check each filter against a fresh
copy of the collection, including navigation, cancellation, thumbnail reads and unchanged vault files.
After checking that browsing left the vault intact, it records a review, creates and previews a
Named version, checks the export report and verifies that only the requested files appeared.
It creates a comparison from that version and another image, checks the source names, reopens it
and edits one caption. It checks toolbar labels, the comparison caption, usage list, draft scroll
position, extraction and template controls at different window sizes. It verifies at least 4.5:1
contrast for the draft dialog’s discard and insert buttons in both default themes, including on hover.
After checking draft protection, shared redactions and the link to earlier versions, it returns from
a ZIP review to edit a missing link and verifies the updated findings on the next export.
The redaction test checks the exported PNGs for both wide windows and tall dialogs.
Run the OCR benchmark separately.

## OCR quality benchmark

After installing dependencies, run the benchmark before and after a recognition change and compare the rows.

```sh
npm run benchmark:ocr
```

To measure your own screenshots, put them in a folder with a `cases.json` and run `node scripts/ocr-benchmark.mjs <folder>` (add `--engine windows` on Windows). The comment at the top of `scripts/ocr-benchmark.mjs` describes the file. Keep screenshots of real work out of git.

The command runs offline. It builds the benchmark and its worker with esbuild in the ignored
`ocr-benchmark/bin/` directory so Node can run both without loading the TypeScript compiler during the
measurement. It uses the plugin's bundled Tesseract worker and WebAssembly core, with the same pixel
preparation, scaling, layout mode, character checks, retries and confidence filter. It loads the pinned English
and German Language data from the installed packages and verifies it against the plugin's release hashes.

The synthetic Screenshots and their expected text are listed in
[quality-cases.json](tests/fixtures/ocr/quality-cases.json). Word recall matches complete words case-insensitively,
keeps accents, and credits each expected occurrence at most once. Extra words include unrecognised spellings
and repetitions beyond the expected count. A junk line contains no expected word and has more than half of
its non-whitespace characters in symbols or fragments of at most two characters. All metrics score the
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

### Exact German labels and technical identifiers

Run either command independently after `npm ci`. Both read the same 11 synthetic Screenshots and
transcriptions in [exact-cases.json](tests/fixtures/ocr/exact-cases.json) offline. The default Windows
comparison and the word and phrase baselines use their original fixture lists.

```sh
npm run benchmark:ocr -- --exact --engine tesseract
npm run benchmark:ocr -- --exact --engine windows
```

Tesseract reads German fixtures with `deu+eng` and the others with `eng`. Windows OCR requires Windows
with German and English OCR support. The run stops if Windows selects a different language.
Add `--only terminal-dark` for the PNG and JPEG of the same terminal, or `--only recognition-area --save`
to inspect the prepared pixels and Recognized text in `ocr-benchmark/out/`.

The score aligns whitespace-separated terms in reading order, minimizing the number of edits.
It preserves case, umlauts and punctuation after Unicode NFC normalization. Each occurrence counts
once. For example, reading `server01 serverol` as `server01 server01` gives one exact match and one
wrong term. A skipped term is **missed**, a substitution is **wrong** and an insertion (including
another copy or stray punctuation) is **extra**. The term error rate divides the sum of those three
counts by the number of expected terms. An added word raises it even when every expected term matches.

The Crop and Pixelation are already drawn into the PNGs. For the Text recognition area, both engines
receive only the rectangle from the manifest, with the plugin's repeated edge pixels. The expected
text omits the excluded row in each case. Any returned term containing excluded text, even with
different case or surrounding punctuation, is also flagged as **EXCLUDED** and fails the run.

#### Tesseract baseline for exact terms

Recorded with Node 22.24.0 on Linux, Tesseract.js 7.0.0, Recognition version 7 and the pinned Language
data. The term error rate was **13.5%** (21 edits in 156 terms). All 78 German terms matched, including
the plain vowels in `Muller`, `Kuchen` and `Losung`. Tesseract read `server01.lab.test` as
`server0l.lab.test` in the terminal PNG and split `Report_2027.xlsx` at the underscore in the file list.

| Screenshot | Exact | Missed | Wrong | Extra | Excluded |
| --- | ---: | ---: | ---: | ---: | ---: |
| 25 German light PNG | 19/19 | 0 | 0 | 0 | 0 |
| 25 German light JPEG | 19/19 | 0 | 0 | 0 | 0 |
| 26 German dark PNG | 20/20 | 0 | 0 | 0 | 0 |
| 26 German dark JPEG | 20/20 | 0 | 0 | 0 | 0 |
| 27 Dark terminal PNG | 16/18 | 0 | 2 | 0 | 0 |
| 27 Dark terminal JPEG | 16/18 | 2 | 0 | 0 | 0 |
| 28 Light file list PNG | 8/13 | 0 | 5 | 2 | 0 |
| 28 Light file list JPEG | 8/13 | 0 | 5 | 3 | 0 |
| 29 Text recognition area | 5/6 | 1 | 0 | 0 | 0 |
| 30 Crop | 3/4 | 1 | 0 | 0 | 0 |
| 31 Pixelation | 6/6 | 0 | 0 | 0 | 0 |
| **Total** | **140/156** | **4** | **12** | **5** | **0** |

Run `npm test -- tests/ocrExact.test.ts` to check the scoring and per-Screenshot limits. A control
read removes the area boundary and verifies that the excluded `serverol` and `8448` trigger a failure.

To regenerate these fixtures offline, run `node scripts/render-ocr-exact.mjs` with local Chrome or
Edge (`CHROME_PATH`). It renders the [scene definitions](scripts/ocr-scenes/scenes.json) into
`ocr-benchmark/exact/` using the plugin's canvas renderer and makes JPEG copies at quality 55 with
`jpeg-js`. The checked-in images used Chromium 156 on Linux with DejaVu Sans at 12 px and DejaVu Sans
Mono at 13 px. Fonts and browser versions can affect the pixels. Review the images and manifest
before copying them into `tests/fixtures/ocr/`.

### Compare Windows OCR and Tesseract

On one Windows device with English and German OCR support, install the locked dependencies with `npm ci`.
From the repository root, run the offline comparison with other heavy workloads stopped.

```sh
npm run benchmark:ocr:compare
```

The command prints a Markdown report and writes it to `ocr-benchmark/out/comparison.md`.
See the [Windows baseline](docs/ocr-comparison.md) for a complete run. The comparison needs no vault,
Obsidian, browser or external OCR service. It reads only the synthetic PNGs in
[quality-cases.json](tests/fixtures/ocr/quality-cases.json) and [cases.json](tests/fixtures/ocr/cases.json).
It counts shared filenames once and checks that their transcriptions and languages agree. This gives
15 Screenshots for word scores, including three outside the quality baseline below. Six have Search phrases.
Each term in a phrase must occur somewhere in the Recognized text, ignoring case and order but keeping
punctuation within terms. The word, accented, extra and junk counts use the quality rules above.

Both engines receive the same source PNGs and apply their own plugin preparation and filters. Windows OCR
must select English for English fixtures and German for German fixtures. Tesseract reads `eng` and
`deu+eng` respectively. A missing language, unexpected Windows selection or engine failure leaves the
affected rows marked `n/a` and the engine total incomplete. The other engine still runs and the command
exits with a nonzero status. The plugin's usual fallback stays unchanged.

Startup includes creating the Windows OCR process or loading and verifying Language data and starting
the bundled Tesseract worker. Each engine warms up on the first Screenshot in its group. The timed reads
include preparation, PNG encoding, recognition, retries and filtering. Fixture loading, decoding and scoring
are outside the timer. Compare timings from the same device and run.

To share a result, review the Markdown report and copy just that file. It includes synthetic filenames and
missed fixture phrases, with no Recognized text or image data. Keep private captures, transcriptions and
any files from `--save` out of the repository. Run `npm test -- tests/ocrComparison.test.ts tests/ocrQualityScore.test.ts`
to check scoring, timing and unavailable engines on any platform.

#### Evaluate Windows preparation settings

On the same Windows setup, run the [candidate comparison](docs/ocr-windows-candidates.md) offline.

```sh
npm run benchmark:ocr:compare -- --candidates
```

This writes `ocr-benchmark/out/candidates.md` and leaves the two-engine report alone. It adds the
11 exact fixtures to the 15 above. Windows OCR reads all 26 with its current settings, with the
scale cap raised to 3×, with Tesseract’s dark-theme preparation enabled and with both changes.
Bundled Tesseract reads the same inputs with the plugin defaults. The five paths run one at a time.
Add `--reverse` after `--candidates` to reverse path order within each language group and write
`ocr-benchmark/out/candidates-reversed.md`. This helps check timing differences near the 2× limit.

Word scores cover every Screenshot. The 11 exact fixtures also get the case-sensitive term score
above. Their `identifiers` lists select which terms count as technical identifiers, including
commands, flags, paths, filenames, hosts, addresses, ports and error codes. Each occurrence counts
in the same alignment. A split filename can earn all its words and still miss its identifier.
Keep those lists in the [scene definitions](scripts/ocr-scenes/scenes.json) when regenerating fixtures.

Every read, including warm-up, uses only the visible pixels inside any Text recognition area.
Returning excluded text on **any** read fails the command and invalidates that path’s total.
The benchmark never substitutes Tesseract for a failed Windows run. The plugin’s fallback is unchanged.

#### Check the 3× Windows scale cap

For the [scale cap follow-up](docs/ocr-windows-scale-cap.md), run both orders on the same Windows
device. Install English and German Windows OCR support and the locked dependencies first.

```sh
npm run benchmark:ocr:compare -- --scale-cap
npm run benchmark:ocr:compare -- --scale-cap --reverse
```

These runs compare current Windows OCR, the unrestricted 3× cap, a selective 3× cap and bundled
Tesseract on the same 26 Screenshots. Selective scaling raises the cap only for English-only
reads when the whole input, including any repeated area edges, fits the 4000 px target at 3×.
The plugin still uses its existing settings.

Keep both `ocr-benchmark/out/scale-cap.md` and `ocr-benchmark/out/scale-cap-reversed.md` for each
device. Check the Windows build, processor, selected languages and revision in each report.
Compare each path with the Windows OCR column in the **same run**. Inspect both orders separately
before combining times. An incomplete total cannot establish a speedup or a quality improvement.

### Baseline

Recognition version 7 keeps the automatic page layout, text-height scaling, dark-theme preparation and noise
filters of version 6. It checks possible umlauts against the pixels when German is selected and compares numeric
endings with digits in the same Screenshot or Text recognition area. Tesseract can retry up to 12 uncertain or
missing rows in single-line mode, including up to three checks of filename extensions.

With Tesseract.js 7.0.0 on the checked-in fixtures, word recall rose from 989 to 1000 of 1009 words, including
26 of 26 accented words (previously 23). Extra words fell from 13 to 10. Neither run produced a junk line.
The last column is the size of the image Tesseract reads on its first pass.

| Screenshot | Word recall | Accented | Extra words | Junk lines | Prepared |
| --- | ---: | ---: | ---: | ---: | ---: |
| German dialog | 100.0% (15/15) | 10/10 | 0 | 0 | 1500×645 |
| German cropped dialog | 96.3% (26/27) | 1/1 | 1 | 0 | 1260×570 |
| German dark settings | 100.0% (43/43) | 3/3 | 0 | 0 | 4343×2443 |
| German drive properties | 100.0% (59/59) | 12/12 | 0 | 0 | 1680×990 |
| Full window with navigation tree | 100.0% (98/98) | 0/0 | 0 | 0 | 4320×2160 |
| Dark settings | 100.0% (82/82) | 0/0 | 3 | 0 | 4343×2443 |
| Phone browser crop | 100.0% (4/4) | 0/0 | 0 | 0 | 984×414 |
| Checklist with icons | 100.0% (26/26) | 0/0 | 0 | 0 | 2010×1230 |
| Dense full window (1920×1080) | 96.4% (216/224) | 0/0 | 6 | 0 | 5333×3000 |
| Dense dark window (1920×1080) | 100.0% (257/257) | 0/0 | 0 | 0 | 5333×3000 |
| Light page with dark sidebar | 100.0% (118/118) | 0/0 | 0 | 0 | 3840×2160 |
| Dark window with light dialog | 100.0% (56/56) | 0/0 | 0 | 0 | 3474×1954 |
| **Total** | **99.1% (1000/1009)** | **26/26** | **10** | **0** | |

The phrase fixtures in [cases.json](tests/fixtures/ocr/cases.json) find all 29 phrases, up from 27.
These catch dropped buttons and punctuation in terms such as `2027.xlsx`, which the word score splits in two.
Run the phrase benchmark separately after changing recognition.

```sh
node --experimental-strip-types scripts/ocr-benchmark.mjs tests/fixtures/ocr
```

### Limits

Tesseract prepares at most 6000 pixels a side and 16 megapixels (`maxSide` and `maxPixels` in
`src/ocr/prepare.ts`). Both dense windows reach that limit. The resizer keeps only the rows needed
for the current output row and writes directly into the grayscale image.

Run `npm run benchmark:ocr:limits` to check both dense windows. Each runs in a fresh process and must
take under 10 seconds including worker startup. The reported peak memory of that process, including
the Tesseract worker, must stay under 350 MB. The full suite reads several images in one process,
so its peak is a separate measurement.

To check just one, run `npm run benchmark:ocr -- --only dense-full --check-limits` or substitute
`dense-dark`. Try other settings with `--x-height`, `--target`, `--max-scale`, `--max-side` and
`--max-pixels`, and read dark-theme Screenshots as they are with `--invert no`. The `--psm` option
sets the layout for full pages. Retries always read a single line.

## Pull requests

- Branch from `main` and keep one change per PR.
- Describe what changed and why from the user's side, and how you tested it. Add a short clip or screenshot for anything visible.
- CI (lint, tests, OCR limits, build) must pass before merging.

## Releases

Releases are cut by the maintainer. Contributors don't need to bump versions.

1. On a branch, run `npm version <x.y.z> --no-git-tag-version`. It updates `package.json`, `manifest.json` and `versions.json`. Commit, open a PR, merge it.
2. That's it: when the merge changes the version in `manifest.json` on `main`, the release workflow builds the plugin, tags the merge commit `<x.y.z>` (no `v` prefix: Obsidian looks the release up by the bare version) and publishes the GitHub release with `main.js`, `manifest.json` and `styles.css` attached and generated notes. Edit highlights into the notes afterwards if you like.

Pushing a version tag by hand (`git tag <x.y.z> && git push origin <x.y.z>`) still works and releases that tag. If a release run fails, for example because the Language data release isn't out yet, fix the cause and re-run the failed run from the Actions tab; nothing was tagged.

The Language data lives in a release of its own, tagged after the Tesseract model (`node language-data.mjs tag` prints it). The release workflow refuses to publish the plugin unless that release exists and its files match the hashes in `src/ocr/languageFiles.ts`. When an upgrade changes the language data, run `node language-data.mjs hashes`, merge, push the new tag (`git tag "$(node language-data.mjs tag)" && git push origin "$(node language-data.mjs tag)"`) and wait for the **Language data release** workflow before merging the plugin's version bump. It publishes the release without marking it Latest.

The release workflow refuses a tag that doesn't match the version in `manifest.json`, `package.json` and `versions.json`. Once it has published, it checks the result. The **Release check** workflow runs the same check (`scripts/check-release.sh`) daily and whenever a release is created, edited or deleted. It fails if the release for the `manifest.json` version is missing, duplicated or not Latest, lacks `main.js`, `manifest.json` or `styles.css`, or if the Language data release that version pins lacks a file or has one whose SHA-256 differs from `src/ocr/languageFiles.ts`. For 0.5.2 and earlier, it checks the language data attached to the version's own release instead. Run it locally with `scripts/check-release.sh Venosta-web/editable-screenshots`.

Never create the release by hand in GitHub's "Draft a new release" form: that makes a second release for the tag without the files, and Obsidian reports the files as missing.

## License

By contributing you agree that your work is released under the project's [MIT License](LICENSE).
