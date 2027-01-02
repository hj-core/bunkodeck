import {
  afterwordParagraphId,
  bodyParagraphId,
  episodeTitleId,
  type ParagraphSection,
  prefaceParagraphId,
  type RawEpisode,
  type RawEpisodeTitle,
  type RawParagraph,
  type RawWorkTitle,
  type SourcePart,
} from '@/domain/site';

// Source parts

/** The elements whose content is never source text (TR-105). */
const SKIPPED_TAGS: ReadonlySet<string> = new Set(['RT', 'RP', 'SCRIPT', 'STYLE']);

/** Whether an element's content is skipped when reading source parts (TR-105). */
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
function readRubyPart(element: Element): SourcePart {
  const reading = [...element.querySelectorAll('rt')].map((rt) => rt.textContent ?? '').join('');
  const base = rubyBaseText(element);
  return { kind: 'ruby', base, reading };
}

/** Yields the parts of one element. */
function* collectElementParts(element: Element): Generator<SourcePart> {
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
function* collectNodeParts(node: Node): Generator<SourcePart> {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      yield { kind: 'text', text: child.textContent ?? '' };
    } else if (child instanceof Element) {
      yield* collectElementParts(child);
    }
  }
}

/**
 * Reads the raw parts of one source element: every text node untrimmed,
 * every `<br>` as a newline text part, and every ruby element as a ruby part
 * with its untrimmed base and reading, in document order (FR-TRANS-03, FR-TRANS-15, TR-105, TR-12).
 */
export function readSourceParts(node: Node): SourcePart[] {
  return [...collectNodeParts(node)];
}

// Episode reading

/** What a matched page is: an episode, or a work page without an episode body. */
export type PageKind = 'episode' | 'work';

/** The selectors one adapter reads an episode page with. */
export interface EpisodeSelectors {
  /** The work-title selectors, tried in order. */
  readonly workTitle: readonly string[];
  /** The short-story work-title selectors, tried in order; falls back to workTitle. */
  readonly shortStoryWorkTitle?: readonly string[];
  /** The episode-title selectors, tried in order. */
  readonly episodeTitle: readonly string[];
  /** The episode body. */
  readonly body: string;
  /** The preface paragraphs; absent when the site has no preface section. */
  readonly prefaceParagraph?: string;
  /** The body paragraphs. */
  readonly bodyParagraph: string;
  /** The afterword paragraphs; absent when the site has no afterword section. */
  readonly afterwordParagraph?: string;
}

/** The episode sections a page reader extracts (TR-09, TR-104). */
export type RawEpisodeParagraphs = Pick<RawEpisode, 'preface' | 'body' | 'afterword'>;

/** The page readers the content script needs from one adapter. */
export interface PageReaders {
  /** Reads the episode body element, or null when the page has none. */
  readonly readBodyElement: (document: Document) => HTMLElement | null;
  /**
   * Maps each translation-item ID to its source element for one episode: the
   * title ID to its non-empty title element, when present, and every paragraph
   * ID across preface, body and afterword to its paragraph element (TR-104).
   */
  readonly readSourceElements: (
    document: Document,
    episodeId: string,
  ) => ReadonlyMap<string, HTMLElement>;
}

/** The readers of one adapter's episode page. */
export interface EpisodeReading {
  /** The body, source-element, episode-title and work-title readers, as the registry needs them. */
  readonly page: PageReaders;
  /** Reads the work title as raw parts, or empty parts when it is absent. */
  readWorkTitle(document: Document, shortStory?: boolean): RawWorkTitle;
  /** Reads the episode-title item with its reserved ID and raw parts. */
  readEpisodeTitle(document: Document, episodeId: string): RawEpisodeTitle;
  /** Reads the preface, body and afterword paragraphs, keeping each section's document index. */
  readParagraphs(document: Document, episodeId: string): RawEpisodeParagraphs;
}

/** One section's selector and ID constructor (TR-09, TR-11). */
interface SectionSelector {
  readonly section: ParagraphSection;
  readonly selector: string | undefined;
  readonly id: (episodeId: string, index: number) => string;
}

/** Whether extracted raw parts contain any non-blank text or ruby reading. */
function partsHaveText(parts: readonly SourcePart[]): boolean {
  return parts.some((part) =>
    part.kind === 'text'
      ? part.text.trim() !== ''
      : part.base.trim() !== '' || part.reading.trim() !== '',
  );
}

/** Reads the first matched element whose extracted parts have text, with those parts, or null. */
function readFirstSource(
  document: Document,
  selectors: readonly string[],
): { element: HTMLElement; parts: SourcePart[] } | null {
  for (const selector of selectors) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element === null) {
      continue;
    }
    const parts = readSourceParts(element);
    if (partsHaveText(parts)) {
      return { element, parts };
    }
  }
  return null;
}

/** Reads the first matched element whose extracted parts have text, or null. */
function readFirstElement(document: Document, selectors: readonly string[]): HTMLElement | null {
  return readFirstSource(document, selectors)?.element ?? null;
}

/** Reads the raw parts of the first matched non-empty element, or empty parts. */
function readFirstParts(document: Document, selectors: readonly string[]): SourcePart[] {
  return readFirstSource(document, selectors)?.parts ?? [];
}

/** Creates the readers of one adapter's episode page over its own selectors. */
export function createEpisodeReading(selectors: EpisodeSelectors): EpisodeReading {
  const sectionSelectors: readonly SectionSelector[] = [
    { section: 'preface', selector: selectors.prefaceParagraph, id: prefaceParagraphId },
    { section: 'body', selector: selectors.bodyParagraph, id: bodyParagraphId },
    { section: 'afterword', selector: selectors.afterwordParagraph, id: afterwordParagraphId },
  ];
  const readSectionElements = (document: Document, config: SectionSelector): HTMLElement[] =>
    config.selector === undefined
      ? []
      : [...document.querySelectorAll<HTMLElement>(config.selector)];
  const readWorkTitle = (document: Document, shortStory = false): RawWorkTitle =>
    readFirstParts(
      document,
      shortStory ? (selectors.shortStoryWorkTitle ?? selectors.workTitle) : selectors.workTitle,
    );
  const readEpisodeTitle = (document: Document, episodeId: string): RawEpisodeTitle => ({
    id: episodeTitleId(episodeId),
    section: 'title',
    parts: readFirstParts(document, selectors.episodeTitle),
  });
  const readParagraphsFor = (
    document: Document,
    episodeId: string,
    config: SectionSelector,
  ): RawParagraph[] =>
    readSectionElements(document, config).map((node, index) => ({
      id: config.id(episodeId, index),
      section: config.section,
      parts: readSourceParts(node),
    }));
  return {
    page: {
      readBodyElement: (document) => document.querySelector<HTMLElement>(selectors.body),
      readSourceElements(document, episodeId) {
        const elements = new Map<string, HTMLElement>();
        const title = readFirstElement(document, selectors.episodeTitle);
        if (title !== null) {
          elements.set(episodeTitleId(episodeId), title);
        }
        for (const config of sectionSelectors) {
          for (const [index, element] of readSectionElements(document, config).entries()) {
            elements.set(config.id(episodeId, index), element);
          }
        }
        return elements;
      },
    },
    readWorkTitle,
    readEpisodeTitle,
    readParagraphs(document, episodeId) {
      const sections: Record<ParagraphSection, RawParagraph[]> = {
        preface: [],
        body: [],
        afterword: [],
      };
      for (const config of sectionSelectors) {
        sections[config.section] = readParagraphsFor(document, episodeId, config);
      }
      return {
        preface: sections.preface,
        body: sections.body,
        afterword: sections.afterword,
      };
    },
  };
}
