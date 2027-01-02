import { isBlankText } from '@/domain/text';
import type { Episode, ExportFormat, Paragraph, StoredTranslation } from '@/domain/translation';
import { copy } from '@/ui/copy';

/** One paragraph of the export: its Japanese text and its translation, or null. */
interface ExportParagraph {
  source: string;
  translation: string | null;
}

/** The paired paragraphs of one episode by section (TR-29). */
interface ExportSections {
  readonly preface: ExportParagraph[];
  readonly body: ExportParagraph[];
  readonly afterword: ExportParagraph[];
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

/** Pairs one section's paragraphs with stored translations by ID; a blank source has none (FR-EXPORT-04, TR-29, TR-76). */
function pairSection(
  paragraphs: readonly Paragraph[],
  byId: ReadonlyMap<string, string>,
): ExportParagraph[] {
  return paragraphs.map((paragraph) => {
    const source = paragraph.text;
    return {
      source,
      translation: isBlankText(source) ? null : (byId.get(paragraph.id) ?? null),
    };
  });
}

/** Pairs each episode section's paragraphs in order with stored translations by ID (TR-29). */
function pairSections(episode: Episode, translation: StoredTranslation): ExportSections {
  const byId = new Map(translation.paragraphs.map((paragraph) => [paragraph.id, paragraph.text]));
  return {
    preface: pairSection(episode.preface, byId),
    body: pairSection(episode.body, byId),
    afterword: pairSection(episode.afterword, byId),
  };
}

/** The translated episode title to export, or null when the source title or the translation is blank (TR-29, TR-76). */
function translatedEpisodeTitle(episode: Episode, translation: StoredTranslation): string | null {
  if (isBlankText(episode.episodeTitle.text) || isBlankText(translation.episodeTitle)) {
    return null;
  }
  return translation.episodeTitle;
}

/** The embedded export style: reading layout, light/dark tokens, dividers and the translation rule (UI-72, UI-73, UI-74, UI-75). */
const exportStyle = `:root {
  color-scheme: light dark;
  --background: #fbfaf7;
  --text: #1f2328;
  --muted: #5c6670;
  --border: #c9cfd6;
}

@media (prefers-color-scheme: dark) {
  :root {
    --background: #17191d;
    --text: #e8e4dc;
    --muted: #a6adb5;
    --border: #4a515a;
  }
}

body {
  max-inline-size: 40rem;
  margin: 0 auto;
  padding: 2rem 1.25rem 4rem;
  background: var(--background);
  color: var(--text);
  font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans JP", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif;
  font-size: 1.0625rem;
  line-height: 1.85;
}

h1 {
  margin-block: 0 0.5rem;
  color: var(--muted);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.5;
}

.source-url {
  margin-block: 0 1.75rem;
  color: var(--muted);
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}

h2 {
  margin-block: 0 0.5rem;
  font-size: 1.65rem;
  line-height: 1.45;
}

p.source,
p.translation {
  white-space: pre-wrap;
}

p.source {
  margin-block: 1.1rem 0.35rem;
}

p.translation {
  border-inline-start: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  margin-block: 0.25rem;
  padding-inline-start: 0.5rem;
}

hr {
  border: 0;
  border-block-start: 3px double var(--border);
  block-size: 0;
  margin-block: 1.85em;
}

p.notice {
  margin-block: 0;
  color: var(--muted);
  font-size: 0.8125rem;
}`;

/** Escapes a text node for HTML (TR-30). */
function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** One section's HTML paragraphs (TR-29, TR-30). */
function htmlParagraphs(paragraphs: readonly ExportParagraph[]): string[] {
  return paragraphs.flatMap(({ source, translation }) => [
    `<p class="source">${escapeHtml(source)}</p>`,
    ...(translation === null
      ? []
      : [`<p class="translation" lang="zh-Hant">${escapeHtml(translation)}</p>`]),
  ]);
}

/** One standalone HTML document: the titles, the URL, the sections and the notice (TR-29, TR-30). */
function htmlDocument(
  episode: Episode,
  sections: ExportSections,
  translatedTitle: string | null,
  url: string,
): string {
  const workTitle = exportWorkTitle(episode);
  const body = [
    ...htmlParagraphs(sections.preface),
    ...(sections.preface.length > 0 ? ['<hr>'] : []),
    ...htmlParagraphs(sections.body),
    ...(sections.afterword.length > 0 ? ['<hr>'] : []),
    ...htmlParagraphs(sections.afterword),
  ];
  return [
    '<!doctype html>',
    '<html lang="ja">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    `<title>${escapeHtml(episode.episodeTitle.text)}</title>`,
    '<style>',
    exportStyle,
    '</style>',
    '</head>',
    '<body>',
    `<h1>${escapeHtml(workTitle)}</h1>`,
    `<p class="source-url">${escapeHtml(url)}</p>`,
    `<h2>${escapeHtml(episode.episodeTitle.text)}</h2>`,
    ...(translatedTitle === null
      ? []
      : [`<p class="translation" lang="zh-Hant">${escapeHtml(translatedTitle)}</p>`]),
    ...body,
    '<hr>',
    `<p class="notice" lang="zh-Hant">${escapeHtml(copy.personalUse)}</p>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** Every ASCII punctuation character in CommonMark's backslash-escape set (TR-125). */
const markdownPunctuation = new Set('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~');

/** Backslash-escapes CommonMark ASCII punctuation so prose stays literal (TR-125). */
function escapeMarkdown(text: string): string {
  let result = '';
  for (const character of text) {
    result += markdownPunctuation.has(character) ? `\\${character}` : character;
  }
  return result;
}

/** The leading ASCII space/tab indentation columns, with tab stops at 4 columns (TR-125). */
function leadingIndentColumns(line: string): number {
  let columns = 0;
  for (const character of line) {
    if (character === ' ') {
      columns += 1;
    } else if (character === '\t') {
      columns += 4 - (columns % 4);
    } else {
      break;
    }
  }
  return columns;
}

/** Whether each line is inside a CommonMark indented code block for the emitted paragraph or blockquote content (TR-125). */
function markdownCodeLines(lines: readonly string[]): boolean[] {
  const result: boolean[] = [];
  let inParagraph = false;
  let inCodeBlock = false;
  for (const line of lines) {
    if (/^[ \t]*$/.test(line)) {
      result.push(inCodeBlock);
      inParagraph = false;
      continue;
    }
    const indent = leadingIndentColumns(line);
    if (inCodeBlock) {
      if (indent >= 4) {
        result.push(true);
      } else {
        inCodeBlock = false;
        inParagraph = true;
        result.push(false);
      }
      continue;
    }
    if (inParagraph) {
      result.push(false);
      continue;
    }
    if (indent >= 4) {
      inCodeBlock = true;
      result.push(true);
    } else {
      inParagraph = true;
      result.push(false);
    }
  }
  return result;
}

/** Escapes prose lines but leaves CommonMark indented-code-block lines literal (TR-125). */
function escapeMarkdownLines(text: string): string {
  const parts = text.split(/(\r\n|\r|\n)/);
  const lines = parts.filter((_, index) => index % 2 === 0);
  const endings = parts.filter((_, index) => index % 2 === 1);
  const codeLines = markdownCodeLines(lines);
  return lines
    .map((line, index) => {
      const escaped = codeLines[index] === true ? line : escapeMarkdown(line);
      return `${escaped}${endings[index] ?? ''}`;
    })
    .join('');
}

/** One Markdown blockquote whose every line carries the prefix (TR-29, UI-69). */
function markdownBlockquote(text: string): string {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => `> ${line}`)
    .join('\n');
}

/** One section's Markdown paragraphs: leading indentation stays, trailing whitespace is trimmed, prose outside code blocks is escaped (TR-29, TR-100, TR-125, UI-69). */
function markdownParagraphs(paragraphs: readonly ExportParagraph[]): string[] {
  return paragraphs.flatMap(({ source, translation }) => [
    escapeMarkdownLines(source.trimEnd()),
    ...(translation === null
      ? []
      : ['', markdownBlockquote(escapeMarkdownLines(translation.trimEnd()))]),
    '',
  ]);
}

/** One present Markdown section with its heading; absent or empty sections emit nothing (TR-29, UI-69). */
function markdownSection(heading: string, paragraphs: readonly ExportParagraph[]): string[] {
  if (paragraphs.length === 0) {
    return [];
  }
  return [`### ${heading}`, '', ...markdownParagraphs(paragraphs)];
}

/** One Markdown document: the titles, the URL, the present sections and the notice (TR-29, TR-100, TR-125). */
function markdownDocument(
  episode: Episode,
  sections: ExportSections,
  translatedTitle: string | null,
  url: string,
): string {
  const body = [
    ...markdownSection(copy.prefaceHeading, sections.preface),
    ...markdownSection(copy.bodyHeading, sections.body),
    ...markdownSection(copy.afterwordHeading, sections.afterword),
  ];
  const workTitle = escapeMarkdown(exportWorkTitle(episode).replace(/\s+/g, ' ').trim());
  const episodeTitle = escapeMarkdown(episode.episodeTitle.text.replace(/\s+/g, ' ').trim());
  return [
    `# ${workTitle}`,
    '',
    url,
    '',
    `## ${episodeTitle}`,
    ...(translatedTitle === null
      ? []
      : ['', markdownBlockquote(escapeMarkdownLines(translatedTitle.trimEnd()))]),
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
 * file (TR-29): the work title, the source URL, the original episode title,
 * the translated episode title when non-empty, each present Japanese section
 * under its heading with its translation, the personal-use notice, and no
 * extension control, cookie or token. The URL is text, never a link.
 */
export function exportEpisode(
  episode: Episode,
  translation: StoredTranslation,
  format: ExportFormat,
  url: string,
): string {
  const sections = pairSections(episode, translation);
  const sourceUrl = canonicalUrl(url);
  const translatedTitle = translatedEpisodeTitle(episode, translation);
  return format === 'html'
    ? htmlDocument(episode, sections, translatedTitle, sourceUrl)
    : markdownDocument(episode, sections, translatedTitle, sourceUrl);
}
