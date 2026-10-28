import { describe, expect, it } from 'vitest';
import { isNearBottom } from '@/chat/scroll';

describe('isNearBottom', () => {
  it('is true at the bottom and a little above it', () => {
    expect(isNearBottom({ scrollTop: 600, scrollHeight: 1000, clientHeight: 400 })).toBe(true);
    expect(isNearBottom({ scrollTop: 540, scrollHeight: 1000, clientHeight: 400 })).toBe(true);
  });

  it('is false when the reader scrolled up', () => {
    expect(isNearBottom({ scrollTop: 300, scrollHeight: 1000, clientHeight: 400 })).toBe(false);
  });

  it('is true when all content fits', () => {
    expect(isNearBottom({ scrollTop: 0, scrollHeight: 300, clientHeight: 400 })).toBe(true);
  });
});
