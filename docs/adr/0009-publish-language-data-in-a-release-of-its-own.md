# 9. Publish Language data in a release of its own

Date: 2026-12-08

## Status

Accepted. Supersedes the part of [ADR 0006](0006-bundle-a-wasm-ocr-engine.md) that attached the Language data to
every plugin release.

## Context

ADR 0006 attached the twelve `*.traineddata.gz` files to every plugin release. Obsidian's automated review of
0.5.1 flags this as "Release contains extra unsupported files". Obsidian installs only `main.js`, `manifest.json`
and `styles.css` and ignores the rest. The data only changes when the Tesseract model changes, but every release
re-uploaded it, and a release that forgot the files would break OCR on first use.

The same review warns of "Direct Filesystem Access". The plugin's own code never uses Node's `fs`. The
`require("fs")` comes from the Node branch of the Tesseract.js core, which esbuild inlines as text into `main.js`.
That branch never runs, because the core runs in a Web Worker without `process`.

## Decision

Publish the Language data once, in a **Language data release** of this repository. Its tag is named after the model,
currently `language-data-4.0.0-best-int`. `node language-data.mjs hashes` writes the tag into
`src/ocr/languageFiles.ts` next to the hashes, so the tag and the hashes change together. The plugin downloads from
`releases/download/<that tag>/` and still checks each file against its pinned hash.

A separate workflow (`language-data.yml`) publishes and attests that release when its tag is pushed, and does not mark
it Latest. Plugin releases carry only `main.js`, `manifest.json` and `styles.css`, and `release.yml` refuses to
publish one unless the pinned Language data release exists and its files match the hashes.

Releases up to 0.5.1 keep their attached files, because installed copies of those versions download from them.

## Considered options

- **Keep attaching the files to every plugin release** and accept the review's recommendation. Rejected: it keeps
  the recommendation on every release and the risk that a release without the files breaks first use.
- **A counter tag such as `language-data-1`, hard-coded in the store.** Rejected: the name says nothing about the
  data, and the URL could drift apart from the hashes.

## Consequences

- The release order matters once the pinned tag changes: merge, push the Language data tag, then release the
  plugin. `release.yml` enforces it.
- Offline users import files from one Language data release, whatever plugin version they run.
- A cached file keeps working across the move, since the cache is keyed by language code and hash.
- On the way into the bundle, `tesseract-core-fix.mjs` strips the core's Node branches (`require("fs")`,
  `require("crypto")`, reading standard input), and the production build fails if `main.js` requires any module other
  than `obsidian`. The patch throws if it no longer fits the core, so a Tesseract.js upgrade has to review it.
