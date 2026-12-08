# 6. Bundle a WASM OCR engine and download Language data from our releases

Date: 2026-12-08

## Status

Accepted. Where the Language data is published is superseded by [ADR 0009](0009-publish-language-data-in-a-release-of-its-own.md).

## Context

Community plugins must not "install or update themselves or their dependencies", and a plugin installs only
`main.js`, `manifest.json` and `styles.css`. Any OCR engine therefore has to ship inside `main.js` or already be
on the user's machine. The team vault's ADR on community plugins forbids plugins that send vault content to external
services, and company networks may block public CDNs.

## Decision

Bundle Tesseract compiled to WebAssembly (Tesseract.js and its core) into `main.js`, with the worker and WASM
loaded from the bundle and never from a CDN. Attach the Language data files to each GitHub release of
this plugin. Download them on first use, verify each against a SHA-256 hash pinned in the code, and cache them per
device outside the vault. Users can also import the files manually on offline machines. By default, OCR reads English plus the
language of Obsidian's interface. The README discloses the download.

## Considered options

- **Run the Tesseract executable installed on the user's machine.** It is faster and more accurate, and the plugin is
  already desktop-only, so Node's `child_process` is allowed. However, Windows and macOS users would have to install
  Tesseract and configure its path, which defeats the purpose of shipping OCR in this plugin. Rejected. It
  could return later as an optional faster backend.
- **Download the engine or data from a public CDN**, as OCR Extractor does through Tesseract.js's defaults.
  Downloading the engine breaks the policy, and the CDN is a third party that the team policy would have to
  allow. Rejected.
- **Bundle English and German Language data into `main.js` as well.** It works offline from the start, but adds
  several more MB for every user and still leaves out every other language. Rejected.

## Consequences

- `main.js` grows from about 50 KB to several MB.
- No vault content leaves the device. The only network use is downloading Language data from this repository's
  releases, so it complies with the team vault's plugin policy.
- Each release must carry the Language data files and their hashes. A release without them breaks first use.
  `language-data.mjs` writes the hashes into `src/ocr/languageFiles.ts` and stages the files for the release
  workflow, and a test checks the hashes against the installed `@tesseract.js-data` packages.
- Tesseract.js 7.0.0 starts the engine with the data, instead of the code, of a language passed as `{ code, data }`.
  The plugin fixes that one spot in the bundled worker script. A test fails if the script no longer contains it,
  so an upgrade can't silently break recognition.
