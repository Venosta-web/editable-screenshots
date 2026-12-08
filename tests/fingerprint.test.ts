import { describe, expect, it } from 'vitest';
import { fingerprintOf } from '../src/fingerprint';

describe('fingerprintOf', () => {
  it('is the SHA-256 of the exact bytes', async () => {
    const bytes = new TextEncoder().encode('abc').buffer;
    await expect(fingerprintOf(bytes)).resolves.toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('differs when one byte changes', async () => {
    const one = await fingerprintOf(new Uint8Array([1, 2, 3]).buffer);
    const two = await fingerprintOf(new Uint8Array([1, 2, 4]).buffer);
    expect(one).not.toBe(two);
  });
});
