# 5. Recognize Screenshot text as an optional setting

Date: 2026-12-08

## Status

Accepted

## Context

Text inside a Screenshot, such as an error message or a dialog title, can't be found with Obsidian's built-in
Search. The design started in the separate repository [Venosta-web/obsidian-ocr-screenshot-search](https://github.com/Venosta-web/obsidian-ocr-screenshot-search) as a standalone plugin for
one Kubuntu vault and then grew to target every desktop. Before building it, we tested OCR Extractor 2.4.2, a
plugin already in the Community directory, on a copy of the sysadmin vault. It already writes text under each
embed, and built-in Search found every test phrase. However, it reads only English (German umlauts were dropped and "ß"
read as "l"), it keeps old text after an image changes or its embed is removed, it has no cleanup command, and
its README does not mention that it downloads its engine from a CDN.

## Decision

Make image text recognition an optional setting in Editable Screenshots, off by default. This plugin already
opens, saves and fingerprints the same PNG, JPEG and WebP Screenshots, runs on desktop only and has a German and
English interface. It knows when a Screenshot is saved, pasted or changed outside Obsidian, so it can refresh
Recognized text at exactly those moments. The team vault also stays on one plugin that we control.

Recognition is limited to Indexed folders. The first run is an explicit **Index embedded images** command that
says how many notes will change before writing anything. After that, saving in the editor, pasting a Screenshot and
detecting an Outside edit update the affected Image text sections. A cleanup command removes every Image text
section in the vault.

## Considered options

- **Contribute the missing parts to OCR Extractor.** Its maintainer asks for a Discussion before any code, and
  several of the changes (Indexed folders, Fingerprints) cut against its stated aim of staying simple. Rejected.
- **Publish a separate OCR plugin.** It would watch the same files as Editable Screenshots and duplicate its
  Fingerprint logic, and it would compete directly with OCR Extractor. Rejected.

## Consequences

- Users who never turn the setting on still download the bundled OCR engine (see ADR 6).
- Text inside a Screenshot that no note embeds (a Standalone image) is not recognized, because no Embedding note
  exists for search to lead to.
