// Exercise the plugin's real image codecs in a disposable, offline browser page.
import { runBrowser } from './run-browser.mjs';

const report = await runBrowser('scripts/redaction-pixels.ts');
if (!report.startsWith('Passed redaction checks')) throw new Error(report);
console.log(report);
