import { expect, it, vi } from 'vitest';
import { OcrEngine } from '../src/ocr/engine';
import { WindowsOcr } from '../src/ocr/windowsOcr';

vi.mock('obsidian', () => ({ Platform: { isWin: true } }));
vi.mock('inline:tesseract-core', () => ({ default: '' }));
vi.mock('inline:tesseract-worker', () => ({ default: '' }));

it('reports Windows readiness for the verified languages only and remembers Tesseract fallback without launching anything from settings', async () => {
  const start = vi.spyOn(WindowsOcr.prototype, 'start').mockResolvedValueOnce('de-DE').mockRejectedValueOnce(new Error('Unavailable'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const engine = new OcrEngine();
    const codes = ['deu', 'eng'];
    expect(engine.selection(codes)).toBe('windows-first');
    expect(start).not.toHaveBeenCalled();
    expect(await engine.usesWindows(codes)).toBe(true);
    expect(engine.selection(codes)).toBe('windows');
    expect(engine.selection(['eng'])).toBe('windows-first');
    expect(await engine.usesWindows(['eng'])).toBe(false);
    expect(engine.selection(codes)).toBe('tesseract');
    expect(start).toHaveBeenCalledTimes(2);
  } finally {
    start.mockRestore();
    warn.mockRestore();
  }
});
