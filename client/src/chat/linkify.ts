export type TextPart =
  { type: 'text'; text: string } | { type: 'link'; text: string; href: string };

// Only http, https and www. links. Other schemes, for example javascript:, stay plain text.
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const TRAILING_PUNCTUATION = /[.,!?;:'"]+$/;

/** Removes the characters at the end that are part of the sentence, not of the link. */
function trimLink(raw: string): string {
  let link = raw.replace(TRAILING_PUNCTUATION, '');
  // A closing bracket belongs to the link only when the link also has the opening bracket.
  while (link.endsWith(')') && count(link, '(') < count(link, ')')) {
    link = link.slice(0, -1).replace(TRAILING_PUNCTUATION, '');
  }
  return link;
}

const count = (text: string, char: string) => text.split(char).length - 1;

/** Splits message text into plain text and links, so that the links can be shown as anchors. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let index = 0;

  for (const match of text.matchAll(LINK)) {
    const link = trimLink(match[0]);
    if (!link) continue;
    const start = match.index;
    if (start > index) parts.push({ type: 'text', text: text.slice(index, start) });
    const href = link.toLowerCase().startsWith('www.') ? `https://${link}` : link;
    parts.push({ type: 'link', text: link, href });
    index = start + link.length;
  }

  if (index < text.length) parts.push({ type: 'text', text: text.slice(index) });
  return parts;
}
