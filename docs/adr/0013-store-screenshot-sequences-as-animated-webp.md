# 13. Store Screenshot sequences as animated WebP

Date: 2026-12-09

## Status

Accepted

## Context

A Screenshot sequence shows several Frames in one place in a note, for example one Frame per setup step. Every
Screenshot so far is an ordinary image with its marks drawn in, so a vault stays readable without the plugin: in
Obsidian Publish, on mobile, on GitHub or in any other Markdown tool.

## Decision

A Screenshot sequence is one animated WebP file in the vault, embedded like any other image. It is rendered from
its Frames, each with its own Original and marks in the Originals folder, just as a Screenshot is rendered from its
Original. Each Frame is encoded losslessly and they are muxed into one animated WebP container. All Frames show for
the same interval, and the sequence loops.

## Considered options

- **A plugin-rendered view** (code block or custom embed) cycling through ordinary Screenshots. It allows pause,
  arrows and per-frame controls, but shows nothing useful without the plugin. Rejected.
- **GIF**. It plays everywhere, but its 256 colours dither interface text, which hurts legibility and OCR. Rejected.
- **APNG**. Lossless and keeps a `.png` extension, but a JPEG or WebP Screenshot would still change format, and it
  is larger than lossless WebP for screenshots. Rejected.

## Consequences

- Playback is fixed by the file: no pause, no buttons, no per-reader control.
- The file has one canvas, wide and tall enough for every Frame. Smaller Frames are centred on a transparent background, so
  they take on the note's background instead of being scaled.
- A Screenshot that becomes a Screenshot sequence may change its extension to `.webp`, so links to it must follow.
- Anything that decodes the file as a still image (thumbnails, OCR without frame access) sees only the first Frame.
- A plugin version without Screenshot sequences opens one as a still and would save Frame 1 over it. The Frames are
  therefore kept apart from the Original and marks file an older version reads and rewrites, so they survive. The
  flattened file no longer matches its Fingerprint, and the next edit treats it as an Outside edit that can be
  restored from the Frames.
