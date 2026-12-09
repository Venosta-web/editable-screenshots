// Windows' built-in OCR (Windows.Media.Ocr), reached through a Windows PowerShell process (ADR 0011). The process
// gets each image as one line of base64 on standard input and answers with one line of JSON, so it never touches the
// vault or any other file. The script and the line protocol are pure; WindowsOcr runs the process.
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import type { OcrWord } from './prepare';

/** Windows OCR language prefixes for the languages the plugin reads, preferred first: the second language, then English. */
export function windowsLanguagePrefixes(codes: string[]): string[] {
  const tags: Record<string, string> = {
    eng: 'en', deu: 'de', fra: 'fr', spa: 'es', ita: 'it', nld: 'nl', por: 'pt', pol: 'pl', ces: 'cs', dan: 'da', swe: 'sv', rus: 'ru',
  };
  const prefixes = codes.map((code) => tags[code]).filter((tag): tag is string => !!tag);
  // English reads every Latin script, so a second language is preferred when Windows has it.
  return [...prefixes.filter((tag) => tag !== 'en'), ...prefixes.filter((tag) => tag === 'en')];
}

/**
 * The PowerShell script. It prints `ready <language tag>` once the engine exists, or `error <message>`, then reads
 * base64 images line by line and answers each with `{"lines":[["word",…],…]}` or `{"error":"…"}`.
 */
export function windowsOcrScript(prefixes: string[]): string {
  const preferred = prefixes.map((prefix) => `'${prefix.replace(/[^a-z-]/gi, '')}'`).join(',');
  return `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
  function Await($operation, [Type]$type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation)); [void]$task.Wait(); $task.Result }
  $available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
  $engine = $null
  foreach ($prefix in @(${preferred})) {
    $match = $available | Where-Object { $_.LanguageTag -eq $prefix -or $_.LanguageTag.StartsWith($prefix + '-') } | Select-Object -First 1
    if ($match) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($match); break }
  }
  if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
  if (-not $engine) { [Console]::Out.WriteLine('error no Windows OCR language is installed'); exit 1 }
  [Console]::Out.WriteLine('ready ' + $engine.RecognizerLanguage.LanguageTag)
} catch { [Console]::Out.WriteLine('error ' + ($_.Exception.Message -replace '\\s+', ' ')); exit 1 }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $memory = New-Object System.IO.MemoryStream (,[Convert]::FromBase64String($line))
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @($result.Lines | ForEach-Object { ,@($_.Words | ForEach-Object { $_.Text }) })
    $bitmap.Dispose(); $stream.Dispose()
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 4 -InputObject @{ lines = $lines }))
  } catch { [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject @{ error = $_.Exception.Message })) }
}
`;
}

/** PowerShell's -EncodedCommand form of a script: base64 of its UTF-16LE text. */
export function encodedCommand(script: string): string {
  const bytes = new Uint8Array(script.length * 2);
  for (let i = 0; i < script.length; i++) {
    const code = script.charCodeAt(i);
    bytes[i * 2] = code & 0xff;
    bytes[i * 2 + 1] = code >> 8;
  }
  return toBase64(bytes);
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** One answer of the script, as lines of words. Windows OCR reports no confidence, so every word counts as certain. */
export function parseAnswer(line: string): OcrWord[][] {
  const answer = JSON.parse(line) as { lines?: unknown; error?: unknown };
  if (typeof answer.error === 'string') throw new Error(`Windows OCR: ${answer.error}`);
  if (!Array.isArray(answer.lines)) throw new Error('Windows OCR: unexpected answer');
  // ConvertTo-Json turns a one-word line into a bare string.
  return answer.lines.map((words: unknown) => (Array.isArray(words) ? words : [words])
    .filter((word): word is string => typeof word === 'string')
    .map((text) => ({ text, confidence: 100 })));
}

/** A running Windows OCR process. Rejects `start` when Windows OCR can't run here. */
export class WindowsOcr {
  private child: ChildProcessWithoutNullStreams | null = null;
  private started: Promise<string> | null = null;
  private key = '';
  private buffer = '';
  private readonly waiting: { resolve: (line: string) => void; reject: (error: Error) => void }[] = [];

  /** Starts the process for these languages, unless it already runs for them. Resolves with the language it reads. */
  start(codes: string[]): Promise<string> {
    const prefixes = windowsLanguagePrefixes(codes);
    const key = prefixes.join(',');
    if (this.started && key === this.key) return this.started;
    this.terminate();
    this.key = key;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand(windowsOcrScript(prefixes))], { windowsHide: true });
    this.child = child;
    child.stdout.setEncoding('utf8');
    // A process that was replaced or stopped can still print or exit; only the current one counts.
    child.stdout.on('data', (chunk: string) => {
      if (this.child === child) this.receive(chunk);
    });
    const fail = (error: Error) => {
      if (this.child !== child) return;
      this.child = null;
      this.started = null;
      for (const waiter of this.waiting.splice(0)) waiter.reject(error);
    };
    child.on('error', fail);
    child.on('exit', () => fail(new Error('Windows OCR stopped')));
    this.started = this.next().then((line) => {
      if (!line.startsWith('ready ')) throw new Error(`Windows OCR: ${line.replace(/^error /, '')}`);
      return line.slice('ready '.length);
    });
    this.started.catch(() => {
      this.started = null;
      this.terminate();
    });
    return this.started;
  }

  /** The words of a PNG or JPEG, line by line. */
  async recognize(codes: string[], image: Uint8Array): Promise<OcrWord[][]> {
    await this.start(codes);
    const child = this.child;
    if (!child) throw new Error('Windows OCR stopped');
    const answer = this.next();
    child.stdin.write(`${toBase64(image)}\n`);
    return parseAnswer(await answer);
  }

  terminate(): void {
    const child = this.child;
    this.child = null;
    this.started = null;
    this.buffer = '';
    for (const waiter of this.waiting.splice(0)) waiter.reject(new Error('Windows OCR stopped'));
    if (child) {
      child.stdin.end();
      child.kill();
    }
  }

  private next(): Promise<string> {
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }

  private receive(chunk: string): void {
    this.buffer += chunk;
    let end: number;
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end).replace(/\r$/, '');
      this.buffer = this.buffer.slice(end + 1);
      if (line) this.waiting.shift()?.resolve(line);
    }
  }
}
