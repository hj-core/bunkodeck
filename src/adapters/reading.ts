import type { Paragraph, ParagraphPart } from '@/domain/translation';

// Paragraph parts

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
      yield { kind: 'text', text: child.textContent ?? '' };
    } else if (child instanceof Element) {
      yield* collectElementParts(child);
    }
  }
}

/**
 * Returns a new parts list with the leading edge of a first text part and the
 * trailing edge of a last one trimmed, and with edge parts that become empty
 * dropped. `parts` is never mutated.
 */
function withEdgesTrimmed(parts: ParagraphPart[]): ParagraphPart[] {
  let start = 0;
  let end = parts.length;
  while (start < end) {
    const part = parts[start];
    if (part?.kind !== 'text' || part.text.trim() !== '') {
      break;
    }
    start += 1;
  }
  while (end > start) {
    const part = parts[end - 1];
    if (part?.kind !== 'text' || part.text.trim() !== '') {
      break;
    }
    end -= 1;
  }
  const trimmed = parts.slice(start, end);
  const head = trimmed[0];
  if (head?.kind === 'text') {
    const text = head.text.trimStart();
    if (text !== head.text) {
      trimmed[0] = { kind: 'text', text };
    }
  }
  const tail = trimmed.at(-1);
  if (tail?.kind === 'text') {
    const text = tail.text.trimEnd();
    if (text !== tail.text) {
      trimmed[trimmed.length - 1] = { kind: 'text', text };
    }
  }
  return trimmed;
}

/**
 * Merges adjacent text runs without trimming them, drops empty runs, and
 * trims only the paragraph's outer edges, so internal spaces and newlines
 * survive.
 */
function mergeTextRuns(parts: Iterable<ParagraphPart>): ParagraphPart[] {
  const merged: ParagraphPart[] = [];
  const run: string[] = [];

  const flush = () => {
    const text = run.join('');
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
  return withEdgesTrimmed(merged);
}

/**
 * Reads the parts of one paragraph element: its text runs merged and trimmed at
 * the edges, with each ruby pair kept as its base and reading, in document order
 * (TR-11, TR-12).
 */
export function readParagraphParts(node: Node): ParagraphPart[] {
  return mergeTextRuns(collectNodeParts(node));
}

// Episode reading

/** What a matched page is: an episode, or a work page without an episode body. */
export type PageKind = 'episode' | 'work';

/** The selectors one adapter reads an episode page with. */
export interface EpisodeSelectors {
  /** The title selectors, tried in order. */
  readonly title: readonly string[];
  /** The episode body. */
  readonly body: string;
  /** The body paragraphs. */
  readonly bodyParagraph: string;
}

/** The page readers the content script needs from one adapter. */
export interface PageReaders {
  /** Reads the episode body element, or null when the page has none. */
  readonly readBodyElement: (document: Document) => HTMLElement | null;
  /** Reads the body paragraph elements, in document order. */
  readonly readParagraphElements: (document: Document) => HTMLElement[];
}

/** The readers of one adapter's episode page. */
export interface EpisodeReading {
  /** The body and paragraph readers, as the registry needs them. */
  readonly page: PageReaders;
  /** Reads the episode title from the first non-empty selector match, or ''. */
  readTitle(document: Document): string;
  /** Reads the body paragraphs, keeping the document index. */
  readParagraphs(document: Document, episodeId: string): Paragraph[];
}

/** Creates the readers of one adapter's episode page over its own selectors. */
export function createEpisodeReading(selectors: EpisodeSelectors): EpisodeReading {
  const readParagraphElements = (document: Document): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>(selectors.bodyParagraph),
  ];
  return {
    page: {
      readBodyElement: (document) => document.querySelector<HTMLElement>(selectors.body),
      readParagraphElements,
    },
    readTitle(document) {
      for (const selector of selectors.title) {
        const title = document.querySelector(selector)?.textContent?.trim();
        if (title !== undefined && title !== '') {
          return title;
        }
      }
      return '';
    },
    readParagraphs(document, episodeId) {
      return readParagraphElements(document).map((node, index) => ({
        id: `${episodeId}:${index}`,
        parts: readParagraphParts(node),
      }));
    },
  };
}
