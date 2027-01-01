import { isBlankText } from '@/domain/text';
import {
  type Episode,
  type ExportFormat,
  episodeParagraphs,
  type StoredTranslation,
} from '@/domain/translation';
import { copy } from '@/ui/copy';

/** The inline-start rule for an exported translation paragraph (TR-29, UI-34). */
const translationStyle = `p.translation {
  border-inline-start: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  margin-block: 0.25rem;
  padding-inline-start: 0.5rem;
}`;

/** One paragraph of the export: its Japanese text and its translation, or null. */
interface ExportParagraph {
  source: string;
  translation: string | null;
}

/** The page URL as its origin and pathname, without query or hash (TR-29). */
function canonicalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/)[0] ?? '';
  }
}

/** The exported work title: the trimmed work title, else the work ID (TR-29). */
function exportWorkTitle(episode: Episode): string {
  const title = episode.workTitle.trim();
  return title === '' ? episode.workId : title;
}

/** Escapes a text node for HTML (TR-30). */
function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Pairs each episode paragraph, in order, with its stored translation by ID; a blank source has none (FR-EXPORT-04, TR-29, TR-76). */
function pairParagraphs(episode: Episode, translation: StoredTranslation): ExportParagraph[] {
  const byId = new Map(translation.paragraphs.map((paragraph) => [paragraph.id, paragraph.text]));
  return episodeParagraphs(episode).map((paragraph) => {
    const source = paragraph.text;
    return {
      source,
      translation: isBlankText(source) ? null : (byId.get(paragraph.id) ?? null),
    };
  });
}

/** The translated episode title to export, or null when the source title or the translation is blank (TR-29, TR-76). */
function translatedEpisodeTitle(episode: Episode, translation: StoredTranslation): string | null {
  if (isBlankText(episode.episodeTitle.text) || isBlankText(translation.episodeTitle)) {
    return null;
  }
  return translation.episodeTitle;
}

/** One Markdown blockquote whose every line carries the prefix (TR-29, UI-34). */
function markdownBlockquote(text: string): string {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => `> ${line}`)
    .join('\n');
}

/** One standalone HTML document: the titles, the URL, the paragraphs and the notice (TR-29, TR-30). */
function htmlDocument(
  episode: Episode,
  paragraphs: ExportParagraph[],
  translatedTitle: string | null,
  url: string,
): string {
  const workTitle = exportWorkTitle(episode);
  const body = paragraphs.flatMap(({ source, translation }) => [
    `<p class="source">${escapeHtml(source)}</p>`,
    ...(translation === null ? [] : [`<p class="translation">${escapeHtml(translation)}</p>`]),
  ]);
  return [
    '<!doctype html>',
    '<html lang="ja">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(episode.episodeTitle.text)}</title>`,
    '<style>',
    translationStyle,
    '</style>',
    '</head>',
    '<body>',
    `<h1>${escapeHtml(workTitle)}</h1>`,
    `<h2>${escapeHtml(episode.episodeTitle.text)}</h2>`,
    ...(translatedTitle === null
      ? []
      : [`<p class="translation">${escapeHtml(translatedTitle)}</p>`]),
    `<p class="source-url">${escapeHtml(url)}</p>`,
    ...body,
    `<p class="notice">${escapeHtml(copy.personalUse)}</p>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** One Markdown document: the titles, the URL, the paragraphs and the notice (TR-29). */
function markdownDocument(
  episode: Episode,
  paragraphs: ExportParagraph[],
  translatedTitle: string | null,
  url: string,
): string {
  const body = paragraphs.flatMap(({ source, translation }) => [
    source,
    ...(translation === null ? [] : ['', markdownBlockquote(translation)]),
    '',
  ]);
  const workTitle = exportWorkTitle(episode).replace(/\s+/g, ' ').trim();
  const episodeTitle = episode.episodeTitle.text.replace(/\s+/g, ' ').trim();
  return [
    `# ${workTitle}`,
    '',
    `## ${episodeTitle}`,
    ...(translatedTitle === null ? [] : ['', markdownBlockquote(translatedTitle)]),
    '',
    url,
    '',
    ...body,
    '---',
    '',
    copy.personalUse,
    '',
  ].join('\n');
}

/**
 * Serializes the open episode and its stored translation as one standalone
 * file (TR-29): the title, the translated episode title when non-empty, the
 * source URL, each Japanese paragraph and its translation, the personal-use
 * notice, and no extension control, cookie or token. The URL is text, never a
 * link.
 */
export function exportEpisode(
  episode: Episode,
  translation: StoredTranslation,
  format: ExportFormat,
  url: string,
): string {
  const paragraphs = pairParagraphs(episode, translation);
  const sourceUrl = canonicalUrl(url);
  const translatedTitle = translatedEpisodeTitle(episode, translation);
  return format === 'html'
    ? htmlDocument(episode, paragraphs, translatedTitle, sourceUrl)
    : markdownDocument(episode, paragraphs, translatedTitle, sourceUrl);
}
