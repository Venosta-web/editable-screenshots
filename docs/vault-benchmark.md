# Benchmark a vault of 1,500 Screenshots

This is the baseline before the Screenshots sidebar. It measures the production editor and
note review in Obsidian. A benchmark script runs the collection scan, loads a fixed set of
thumbnails and handles cancellation. Use the same vault and machine when comparing a future
sidebar with these results.

## Reproduce the run

From the repository root with Node.js 22 and the locked dependencies installed, run
`npm run fixture:vault` to make a collection for manual testing. Each invocation creates a new
`vault-benchmark/sample-*/` directory. Open only its `Vault/` subfolder in Obsidian.
`expected.json` beside it lists the usage and findings for each path, plus missing attachments.
`replacement.png` is the one-image change. These generated files stay out of Git.

For automated measurements, use Linux with an installed desktop Obsidian executable and a
working Electron sandbox. Set `OBSIDIAN_PATH` to the executable on that machine.

```sh
OBSIDIAN_PATH=/opt/Obsidian/obsidian npm run benchmark:vault
```

The command builds the plugin and generates its own temporary vault and profile. It starts
Obsidian headlessly with external host resolution blocked and uses Playwright Core to connect
to that process's temporary loopback endpoint. It checks the vault path before enabling the
local plugin. It accepts no existing vault or running session. The process and temporary files
are removed after the run. The ignored `vault-benchmark/report-*.json` contains the machine,
plugin hash, fixture version, timings, individual latency samples, read counters and findings.

Keep other heavy workloads stopped. Run `npm run benchmark:ocr:limits` separately.
Use `npm test -- tests/vaultFixture.test.ts` to check the fixture without a desktop installation.

## Fixture v1

The generator uses the repository's synthetic [OCR scenes](../tests/fixtures/ocr). It tiles the
dense window into 3840 × 2160 captures. The [two WebP Frames](../tests/fixtures/vault) are
quality-75 encodings of `12-form-with-marks.png` and `14-banners-buttons.png`. Each sequence
uses the plugin's WebP writer and has its own interval. PNGs carry a capture number in a text
chunk. All 1,500 finished files have distinct Fingerprints, although they reuse visual content.
The benchmark exercises file counts and image dimensions with a smaller variety of pixels than
a real vault.

| What to check | Expected |
| --- | ---: |
| Finished Screenshots | 1,500 |
| Standard PNGs at 1280 × 720 | 1,400 |
| Large PNGs at 3840 × 2160 | 50 |
| Two-Frame WebP sequences at 1280 × 720 | 50 |
| Active / archived Markdown notes | 120 / 30 |
| Resolved embeds / distinct note and Screenshot pairs | 1,950 / 1,649 |
| Screenshots embedded more than once / in multiple notes | 301 / 151 |
| Unused Screenshots | 150 |
| Missing attachment paths | 12 |
| Missing editable Originals | 30 (25 stills and 5 missing second Frames) |
| Outside edits before / after the change | 25 / 26 |
| Pending recognition | 30 |
| Reversible / Secure pixelation | 25 / 25 |
| Screenshots modified before 2026-01-01 UTC | 150 |

Each note has 13 resolved embeds. `Captures/shot-0001.png` appears 301 times in 150 notes.
An ordinary link and inline code in every note refer to `shot-1500.webp`, which has zero embeds.
The 1,050 Screenshots without editing records do not count as missing Originals. The age check
uses fixed file times and never marks an image outdated. Categories can overlap.

## Recorded baseline

Measured on 2026-12-18 at plugin source `60901d8`, fixture v1 (82,192,192 content bytes).
The cloud Linux 6.18.64 machine used an AMD EPYC 9V74, a four-CPU quota and a 32 GiB memory
limit. Node.js 22.24.0 launched Obsidian 1.15.1 with Electron 43.8.9 and Chromium 150.0.7871.250
at 1280 × 800 with GPU acceleration disabled. The isolated test environment used a launcher
with Electron sandboxing disabled because its sandbox helper was unavailable.

| Measurement | Cold | Warm | One image changed |
| --- | ---: | ---: | ---: |
| 4K editor open (ms) | 266.7 | 117.2 | 98.6 |
| Collection scan (ms) | 3,051.6 | 2,234.6 | 3,008.3 |
| Note review open (ms) | 12.5 | 3.1 | 3.5 |
| Draw and undo cycles | 87 | 65 | 83 |
| Drawing latency p50 / p95 (ms) | 6.9 / 15.1 | 7.4 / 12.4 | 7.5 / 15.0 |
| Slowest draw (ms) | 19.8 | 24.8 | 80.8 |
| Peak renderer RSS (MiB) | 356.9 | 404.7 | 364.0 |
| Stop latency (ms) | 0.4 | 0.6 | 0.5 |
| Screenshots checked when stopped | 101 | 101 | 101 |
| Thumbnail reads | 12 | 12 | 12 |
| Finished image reads, including thumbnails | 463 | 463 | 463 |
| Original image reads | 1 | 1 | 1 |
| Editing record reads | 954 | 954 | 954 |
| Existence checks | 7,607 | 7,607 | 7,607 |
| Unexpected vault writes | 0 | 0 | 0 |

The warm pass saved time but repeated the same reads. Even after changing one image the scan
still checked all 1,500 images. Compare those counts when adding caching. The largest observed
delay was 80.8 ms after the change. These are observations from one three-pass run. Repeat on
the same machine before drawing conclusions about small timing differences.

## How to interpret the measurements

1. **Cold** starts with a new profile after Obsidian has indexed the notes and the first guide
   has settled for one second in Source mode. It measures the first editor open through the
   first 4K canvas paint. Startup and OS disk-cache eviction are outside this measurement.
   **Warm** repeats in the same process. For the third pass the runner replaces only
   `Captures/shot-0002.png`, keeps its old editing record and waits for Obsidian to see the change.
2. The [scan](../scripts/vault-probe.mjs) reads all notes including the archive, then queries
   usage, saved records, Frame inventories and Fingerprints through the plugin. It decodes the
   first 12 finished images at 128 × 72 and releases each bitmap. The read counters cover editor
   opening and the full scan. They count calls to the plugin's storage methods, including repeated
   lookups, and exclude the later review and cancellation pass.
3. During the scan, the runner selects Highlight, schedules Space at a 16 ms delay and measures
   from its due time through the editor's next animation callback. It checks that Undo became
   available, undoes the mark and waits a frame. This captures queue delay and canvas drawing.
   It excludes physical keyboard and monitor latency. Percentiles use the nearest rank.
4. The runner closes the unchanged editor, opens **Review screenshots in this note** until the
   first image loads, then closes it. A new scan schedules cancellation after image 100.
   Stop time includes timer scheduling and the in-flight check. The runner checks each path's
   findings, listens for vault writes and compares content hashes between passes. Obsidian's
   own `.obsidian/` workspace files are excluded.
5. Linux `/proc` provides the renderer's resident memory sampled every 20 ms throughout each
   pass. That includes the note and editor, review and cancelled scan. The report also records
   the renderer's lifetime high-water mark. Other processes and the fixture generator are separate.

## Separate OCR run

Recognition was off throughout the collection run. The existing offline English Tesseract
benchmark ran each dense scene in a fresh process on the same machine.

| Scene | Time | Peak process RSS | Word recall |
| --- | ---: | ---: | ---: |
| Dense full window | 5.1 s | 304 MiB | 216/224 (96.4%) |
| Dense dark window | 5.9 s | 289 MiB | 257/257 (100%) |

Both passed the [OCR limits](../CONTRIBUTING.md#limits). Those limits apply only to OCR processes.
