# Windows OCR and bundled Tesseract

[Reproduce this baseline](../CONTRIBUTING.md#compare-windows-ocr-and-tesseract) with `npm run benchmark:ocr:compare`.
Recorded on 15 December 2026 on one device.

Both engines found all 29 Search phrases across the six Screenshots with phrase checks.
Across all 15 Screenshots, Tesseract matched 34 more expected words, including both accented words
Windows OCR missed in the German drive properties dialog. Windows OCR took about 13 seconds per
pass and Tesseract about 50 seconds. These timings apply to this device and fixture set.

- Windows 11 Pro (build 10.0.26300), x64, Node v26.14.0
- Editable Screenshots 0.7.3, revision `8335b83af7223bca6d53dbef2cd528cef84ca814`, Recognition version 7
- Windows OCR languages available — de-DE, en-US
- Tesseract.js 7.0.0, language-data-4.0.0-best-int
- 15 synthetic Screenshots from both fixture lists, counted once each

| Total | Windows OCR | Tesseract |
| --- | ---: | ---: |
| Search phrases | 29/29 | 29/29 |
| Exact words | 1141/1190 | 1175/1190 |
| Accented | 24/26 | 26/26 |
| Extra words | 21 | 10 |
| Junk lines | 4 | 0 |
| Read (ms) | 13032 | 49724 |

Each cell below shows **Windows OCR · Tesseract**. A dash means no expected phrases or accented words.

Times are means of 3 reads after one warm-up per engine and language group. The first timed read supplies the scores.
Total read time sums the means before rounding. Startup is separate.

## Reading order deu+eng

- Windows OCR — de-DE in 816 ms
- Tesseract — deu+eng in 506 ms

| Screenshot | Search phrases | Exact words | Accented | Extra words | Junk lines | Read (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 19-german-dialog.png | — · — | 15/15 · 15/15 | 10/10 · 10/10 | 0 · 0 | 0 · 0 | 129 · 648 |
| 10-cropped-dialog.png | 4/4 · 4/4 | 25/27 · 26/27 | 1/1 · 1/1 | 2 · 1 | 0 · 0 | 110 · 1345 |
| 08-windows-settings-de-dark.png | 5/5 · 5/5 | 42/43 · 43/43 | 3/3 · 3/3 | 1 · 0 | 0 · 0 | 1109 · 4014 |
| 20-german-drive-properties.png | — · — | 54/59 · 59/59 | 10/12 · 12/12 | 2 · 0 | 0 · 0 | 227 · 1913 |

## Reading order eng

- Windows OCR — en-US in 859 ms
- Tesseract — eng in 368 ms

| Screenshot | Search phrases | Exact words | Accented | Extra words | Junk lines | Read (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 16-workspace-tree.png | — · — | 96/98 · 98/98 | — · — | 0 · 0 | 0 · 0 | 1036 · 3817 |
| 02-settings-dark.png | 5/5 · 5/5 | 82/82 · 82/82 | — · — | 0 · 3 | 0 · 0 | 1176 · 4189 |
| 17-phone-heading.png | — · — | 4/4 · 4/4 | — · — | 0 · 0 | 0 · 0 | 58 · 178 |
| 18-checklist.png | — · — | 26/26 · 26/26 | — · — | 1 · 0 | 1 · 0 | 316 · 1211 |
| 21-dense-full-window.png | — · — | 203/224 · 216/224 | — · — | 4 · 6 | 0 · 0 | 1874 · 7902 |
| 22-dense-dark-window.png | — · — | 251/257 · 257/257 | — · — | 1 · 0 | 0 · 0 | 1995 · 9828 |
| 23-mixed-dark-sidebar.png | — · — | 118/118 · 118/118 | — · — | 0 · 0 | 0 · 0 | 859 · 3659 |
| 24-dark-light-dialog.png | — · — | 55/56 · 56/56 | — · — | 1 · 0 | 1 · 0 | 900 · 2304 |
| 04-terminal.png | 5/5 · 5/5 | 97/104 · 102/104 | — · — | 7 · 0 | 0 · 0 | 1453 · 4609 |
| 12-form-with-marks.png | 5/5 · 5/5 | 29/33 · 29/33 | — · — | 2 · 0 | 2 · 0 | 935 · 1886 |
| 14-banners-buttons.png | 5/5 · 5/5 | 44/44 · 44/44 | — · — | 0 · 0 | 0 · 0 | 855 · 2221 |
