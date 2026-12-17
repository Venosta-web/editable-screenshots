# 24. Keep on-demand text extraction separate from indexing

Date: 2026-12-16

## Status

Accepted

## Context

An administrator wants to copy a command from a terminal capture without enabling search indexing
for the note. The [indexing rules](0005-recognize-screenshot-text-as-an-optional-setting.md) limit
which notes get Image text sections. Search also [filters noise](0016-leave-out-lines-that-are-noise.md)
and can lose punctuation or spacing that matters in a command.

## Decision

**Extract text** reads a temporary selection on request, even with indexing off. It reads only the
[visible image](0007-recognize-only-the-embedded-screenshot.md), respecting the Crop, Pixelation and
Redaction. The author reviews and can correct the result before choosing how to use it.

The selection leaves saved Text recognition areas, Image text sections and indexing settings unchanged.
Area-only recognition continues to govern Search. Inserting a result in the note creates
[author-controlled Markdown](0019-leave-inserted-markdown-under-author-control.md).

## Consequences

An author can extract a value once without changing what other notes index. If the author copies that
value into the guide, a later Redaction on the Screenshot cannot remove it from the author's prose.
