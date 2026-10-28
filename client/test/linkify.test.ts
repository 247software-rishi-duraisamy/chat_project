import { describe, expect, it } from 'vitest';
import { splitLinks } from '@/chat/linkify';

describe('splitLinks', () => {
  it('returns plain text without links as one part', () => {
    expect(splitLinks('hello there')).toEqual([{ type: 'text', text: 'hello there' }]);
  });

  it('finds http and https links between text', () => {
    expect(splitLinks('see https://example.com/a?b=1 and http://x.org')).toEqual([
      { type: 'text', text: 'see ' },
      { type: 'link', text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
      { type: 'text', text: ' and ' },
      { type: 'link', text: 'http://x.org', href: 'http://x.org' },
    ]);
  });

  it('adds https to a link that starts with www.', () => {
    expect(splitLinks('www.example.com')).toEqual([
      { type: 'link', text: 'www.example.com', href: 'https://www.example.com' },
    ]);
  });

  it('does not include punctuation at the end of a sentence', () => {
    expect(splitLinks('Look: https://example.com/page.')).toEqual([
      { type: 'text', text: 'Look: ' },
      { type: 'link', text: 'https://example.com/page', href: 'https://example.com/page' },
      { type: 'text', text: '.' },
    ]);
  });

  it('keeps a closing bracket that belongs to the link, but not one that closes the text', () => {
    expect(splitLinks('(https://en.wikipedia.org/wiki/Chat_(software))')[1]).toMatchObject({
      href: 'https://en.wikipedia.org/wiki/Chat_(software)',
    });
    expect(splitLinks('(https://example.com)')).toEqual([
      { type: 'text', text: '(' },
      { type: 'link', text: 'https://example.com', href: 'https://example.com' },
      { type: 'text', text: ')' },
    ]);
  });

  it.each(['javascript:alert(1)', 'data:text/html,<script>', 'ftp://example.com', 'mailto:a@b.c'])(
    'does not make a link from %s',
    (text) => {
      expect(splitLinks(text)).toEqual([{ type: 'text', text }]);
    },
  );
});
