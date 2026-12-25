import type { ParagraphPart, RawParagraph } from '@/domain/translation';

// Paragraph parts

/** The elements whose content is never paragraph text (TR-11). */
const SKIPPED_TAGS: ReadonlySet<string> = new Set(['RT', 'RP', 'SCRIPT', 'STYLE']);

/** Whether an element's content is skipped when reading paragraph parts (TR-11). */
function isSkippedElement(element: Element): boolean {
  return SKIPPED_TAGS.has(element.tagName);
}

/** Reads the base text of a ruby element, outside the skipped elements. */
function rubyBaseText(node: Node): string {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.textContent ?? '';
    } else if (child instanceof Element && !isSkippedElement(child)) {
      text += rubyBaseText(child);
    }
  }
  return text;
}

/** Reads a ruby element as a raw ruby part with its untrimmed base and reading. */
function readRubyPart(element: Element): ParagraphPart {
  const reading = [...element.querySelectorAll('rt')].map((rt) => rt.textContent ?? '').join('');
  const base = rubyBaseText(element);
  return { kind: 'ruby', base, reading };
}

/** Yields the parts of one element. */
function* collectElementParts(element: Element): Generator<ParagraphPart> {
  if (isSkippedElement(element)) {
    return;
  }
  switch (element.tagName) {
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
 * Reads the raw parts of one paragraph element: every text node untrimmed,
 * every `<br>` as a newline text part, and every ruby element as a ruby part
 * with its untrimmed base and reading, in document order (FR-TRANS-03, TR-11, TR-12).
 */
export function readParagraphParts(node: Node): ParagraphPart[] {
  return [...collectNodeParts(node)];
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
  readParagraphs(document: Document, episodeId: string): RawParagraph[];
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
