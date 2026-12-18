# Benchmark a vault of 1,500 Screenshots

The benchmark runs the installed Screenshots sidebar, draws in the editor during its scan
and checks the results against the generated collection. The [earlier baseline](#recorded-baseline)
used a separate scan before the sidebar was available.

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
OBSIDIAN_PATH=/opt/Obsidian/obsidian npm run test:sidebar
```

Each command builds the plugin and generates its own temporary vault and profile. It starts
Obsidian headlessly with external host resolution blocked and uses Playwright Core to connect
to that process's temporary loopback endpoint. It checks the vault path before enabling the
local plugin. It accepts no existing vault or running session. The process and temporary files
are removed after the run. The ignored `vault-benchmark/report-*.json` contains the machine,
plugin hash, fixture version, timings, individual latency samples, read counters and findings.
The separate sidebar test visits every page of each filter, compares the displayed paths
with the fixture and checks search, navigation, editing, cancellation and thumbnail visibility.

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

## Sidebar results

Measured on 2026-12-18 with fixture v1 (82,192,192 content bytes) and production bundle
`3924bb31bfa3` (SHA-256 prefix). The cloud machine ran Linux 6.18.64 on an AMD EPYC 9V74
with a four-CPU quota and 32 GiB memory limit. Node.js 22.24.0 launched Obsidian 1.15.1
with Electron 43.8.9 and Chromium 150.0.7871.250 at 1280 × 800. The isolated launcher
disabled GPU acceleration and Electron sandboxing because the sandbox helper was unavailable.

| Measurement | Cold | Warm | One image changed |
| --- | ---: | ---: | ---: |
| 4K editor open (ms) | 167.8 | 150.0 | 160.8 |
| Whole vault scan (ms) | 1,238.2 | 56.3 | 49.5 |
| Note review open (ms) | 16.0 | 12.8 | 8.4 |
| Draw and undo cycles | 33 | 2 | 1 |
| Drawing latency p50 / p95 (ms) | 8.0 / 14.1 | 17.5 / 24.4 | 17.5 / 17.5 |
| Slowest draw (ms) | 22.3 | 24.4 | 17.5 |
| Peak renderer RSS (MiB) | 376.8 | 390.0 | 439.5 |
| Stop latency (ms) | 4.6 | 1.0 | 3.9 |
| Checks completed when stopped | 100 | 100 | 100 |
| Images checked for changes | 1,500 | 0 | 1 |
| Thumbnail reads | 5 | 0 | 1 |
| Finished image reads, including thumbnails | 456 | 1 | 3 |
| Original image reads by the editor | 1 | 1 | 1 |
| Editing record reads | 454 | 4 | 5 |
| Existence checks | 3,057 | 7 | 9 |
| Unexpected vault writes | 0 | 0 | 0 |

Every path matched its expected usage and findings. Replacing just `shot-0002.png` raised
the Outside edit count from 25 to 26. Only its check and thumbnail needed repeating. All
150 older files stayed unflagged. The short repeat scans allowed only one or two drawings,
so those latency samples cannot establish a trend. Peak memory includes the open editor
and the separate cancellation test. This run reached 439.5 MiB across all three passes.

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

The baseline checked all 1,500 images on every pass and decoded 12 fixed thumbnails inside
the timed scan. It scheduled cancellation after 100 images in a separate sequential scan.
The sidebar loads visible previews after laying out the rows. The workloads differ, so use
the read counts to compare reuse and repeat on the same machine before interpreting timings.

## How to interpret the measurements

1. **Cold** starts with a new profile after Obsidian has indexed the notes and the first guide
   has settled for one second in Source mode. The runner opens the sidebar and clears the
   initial note's index and thumbnails. It measures the first editor open through the
   first 4K canvas paint. Startup and OS disk-cache eviction are outside this measurement.
   **Warm** repeats in the same process. For the third pass the runner replaces only
   `Captures/shot-0002.png`, keeps its old editing record and waits for Obsidian to see the change.
2. The [probe](../scripts/vault-probe.mjs) selects Whole vault and uses Refresh on subsequent
   passes. Scan time ends when the rows are ready. The runner then waits for visible previews.
   Read counters include editor opening, the full scan and visible thumbnail reads. The sidebar
   reads finished bytes for saved Fingerprints and previews. Only the editor reads Original pixels.
   The runner checks missing attachment paths separately because they have no sidebar row.
3. During the scan, the runner selects Highlight, queues Space immediately for the first draw
   and at a 16 ms delay for subsequent draws. It measures
   from its due time through the editor's next animation callback. It checks that Undo became
   available, undoes the mark and waits a frame. This captures queue delay and canvas drawing.
   It excludes physical keyboard and monitor latency. Percentiles use the nearest rank.
4. The runner closes the unchanged editor, opens **Review screenshots in this note** until the
   first image loads, then closes it. The runner uses a fresh index for a separate scan and
   schedules a click on Cancel after 100 image checks. Stop time includes timer scheduling and
   outstanding reads. The completed index is restored for the next pass. Read counts exclude
   note review and the cancellation test. The runner checks each path's
   findings, listens for vault writes and compares content hashes between passes. Obsidian's
   own `.obsidian/` workspace files are excluded.
5. Linux `/proc` provides the renderer's resident memory sampled every 20 ms throughout each
   pass. That includes the note and editor, review and cancelled scan. The report also records
   the renderer's lifetime high-water mark. Other processes and the fixture generator are separate.

## Separate OCR run

Recognition was off throughout the collection run. After the sidebar checks, the offline
English Tesseract benchmark ran each dense scene in a fresh process on the same machine.

| Scene | Time | Peak process RSS | Word recall |
| --- | ---: | ---: | ---: |
| Dense full window | 4.3 s | 290 MiB | 216/224 (96.4%) |
| Dense dark window | 5.2 s | 298 MiB | 257/257 (100%) |

Both passed the [OCR limits](../CONTRIBUTING.md#limits). Those limits apply only to OCR processes.
