# 8. Store Recognized text in a callout beneath each embed

Date: 2026-12-08

## Status

Accepted

## Context

Obsidian's built-in Search returns notes, not images. For a search on text inside a Screenshot to lead to the
note that shows it, that text has to be in the note's Markdown. The text then follows the vault's sync and backup,
and shows up in Git diffs. Several devices may index the same synced vault, and the format cannot change once notes
contain it without migrating them.

On Obsidian 1.15.1, built-in Search returned the Embedding note for text stored in a collapsed callout, and
clicking a result opened that note. Control notes without the callout were not returned. OCR Extractor uses the
same layout successfully.

## Decision

Write one collapsed callout directly beneath the first embed of each Screenshot in an Embedding note:

```markdown
![[QNAP – Speicherpool erstellen.webp]]

> [!image-text]- Image text
> <!-- fingerprint: <SHA-256 of the Screenshot> languages: <codes, such as eng+deu> -->
> <Recognized text>

```

- The plugin recognizes its sections only by the `image-text` callout type.
- The title is always "Image text". It does not follow the interface language, because teammates with different
  languages would otherwise keep rewriting it.
- A blank line follows the section. Without it, a line right below would continue the callout and vanish into it
  while it is collapsed.
- The comment records the languages too: changing the Second language makes the text out of date.
- Recognized text is escaped where it would otherwise become Markdown, such as a line starting with `#` or `-`.
- When the Fingerprint and languages still match, the plugin skips OCR and writes nothing.
- Writes go through `Vault.process` and change only Image text sections.
- When an embed is removed, its section is removed too.

## Considered options

- **Separate generated notes per image.** Search would return those notes instead of the one showing the
  Screenshot. Rejected.
- **One section at the bottom of the note for all its images.** It is tidier, but it is harder to tell which
  text belongs to which image, and a search result jumps away from the Screenshot. Rejected.
- **Plugin storage outside the Markdown**, with a custom search view. That gives up built-in Search, other search
  plugins and the operating system's file search. Rejected.

## Consequences

- Because writes are skipped when nothing changed, two synced Indexing devices don't conflict.
- Manual edits inside an Image text section are lost on the next refresh.
- A rename keeps the section attached, because Obsidian rewrites the embed link and the section sits beside it.
