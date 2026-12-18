import { expect, it, vi } from 'vitest';
import { Thumbnails } from '../src/thumbnails';

it('drops rows scrolled away before a read starts and releases late results on stop', async () => {
  let finish!: (image: string) => void;
  const read = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
  const thumbnails = new Thumbnails(read);
  const draw = vi.fn();
  thumbnails.show('visible.png', draw);
  thumbnails.show('scrolled.png', draw);
  thumbnails.hide('scrolled.png');
  finish('late');
  thumbnails.stop();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(read).toHaveBeenCalledExactlyOnceWith('visible.png');
  expect(draw).not.toHaveBeenCalled();
});

it('reuses previews up to the bound and rereads only evicted or changed images', async () => {
  const read = vi.fn(async (path: string) => path);
  const thumbnails = new Thumbnails(read, 2);
  const show = (path: string) => new Promise<string | null>(resolve => thumbnails.show(path, resolve));
  for (const path of ['a', 'b', 'a', 'c', 'a', 'b']) expect(await show(path)).toBe(path);
  expect(read.mock.calls.flat()).toEqual(['a', 'b', 'c', 'b']);
  thumbnails.invalidate('a');
  read.mockRejectedValueOnce(new Error('Decode failed'));
  expect(await show('a')).toBeNull();
  expect(await show('a')).toBe('a');
  expect(await show('b')).toBe('b');
  expect(read.mock.calls.flat()).toEqual(['a', 'b', 'c', 'b', 'a', 'a']);
});
