import { describe, expect, it } from 'vitest';
import { imageDisplaySize } from '@/components/Attachments';

describe('imageDisplaySize', () => {
  it('makes a wide image fit the width of the box', () => {
    expect(imageDisplaySize(1600, 900)).toEqual({ width: 288, height: 162 });
  });

  it('makes a tall image fit the height of the box', () => {
    expect(imageDisplaySize(900, 1600)).toEqual({ width: 162, height: 288 });
  });

  it('keeps a small image at its own size', () => {
    expect(imageDisplaySize(120, 80)).toEqual({ width: 120, height: 80 });
  });
});
