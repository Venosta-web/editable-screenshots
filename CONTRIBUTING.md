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

## Pull requests

- Branch from `main` and keep one change per PR.
- Describe what changed and why from the user's side, and how you tested it. Add a short clip or screenshot for anything visible.
- CI (lint, tests, build) must pass before merging.

## Releases

Releases are cut by the maintainer, as described in [README → Releasing](README.md#releasing). Contributors don't need to bump versions.

## License

By contributing you agree that your work is released under the project's [MIT License](LICENSE).
