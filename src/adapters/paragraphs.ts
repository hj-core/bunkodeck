import type { ParagraphPart } from '@/domain/translation';

/** Reads the base text of a ruby element, outside rt and rp. */
function rubyBaseText(node: Node): string {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.textContent ?? '';
    } else if (child instanceof Element && child.tagName !== 'RT' && child.tagName !== 'RP') {
      text += rubyBaseText(child);
    }
  }
  return text;
}

/** Reads a ruby element as a ruby part, or its base as text when there is no reading. */
function readRubyPart(element: Element): ParagraphPart {
  const reading = [...element.querySelectorAll('rt')]
    .map((rt) => rt.textContent ?? '')
    .join('')
    .trim();
  const base = rubyBaseText(element).trim();
  return reading === '' ? { kind: 'text', text: base } : { kind: 'ruby', base, reading };
}

/** Yields the parts of one element. */
function* collectElementParts(element: Element): Generator<ParagraphPart> {
  switch (element.tagName) {
    case 'RT':
    case 'RP':
    case 'SCRIPT':
    case 'STYLE':
      return;
    case 'BR':
      yield { kind: 'text', text: '\n' };
      return;
    case 'RUBY':
      yield readRubyPart(element);
      return;
    default:
      yield* collectNodeParts(element);
  }
}

/** Yields the raw parts of a node, in document order. */
function* collectNodeParts(node: Node): Generator<ParagraphPart> {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? '';
      if (text.trim() !== '') {
        yield { kind: 'text', text };
      }
    } else if (child instanceof Element) {
      yield* collectElementParts(child);
    }
  }
}

/** Merges adjacent text runs, trims each run and drops empty runs. */
function mergeTextRuns(parts: Iterable<ParagraphPart>): ParagraphPart[] {
  const merged: ParagraphPart[] = [];
  const run: string[] = [];

  const flush = () => {
    const text = run.join('').trim();
    if (text !== '') {
      merged.push({ kind: 'text', text });
    }
    run.length = 0;
  };

  for (const part of parts) {
    if (part.kind === 'text') {
      run.push(part.text);
    } else {
      flush();
      merged.push(part);
    }
  }
  flush();
  return merged;
}

/**
 * Reads the parts of one paragraph element: its text runs merged and trimmed,
 * with each ruby pair kept as its base and reading, in document order
 * (TR-11, TR-12).
 */
export function readParagraphParts(node: Node): ParagraphPart[] {
  return mergeTextRuns(collectNodeParts(node));
}
