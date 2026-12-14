import type { Catalog } from '@/domain/types';

/**
 * Serializes the catalog for the prompt as the translation-rules section: the
 * style text, then every enabled term pair in stored order, then the notes in
 * stored order, each under its own heading. An empty part is omitted, and no
 * term pair is filtered by whether it occurs in the episode.
 */
export function serializeCatalog(catalog: Catalog): string {
  const sections: string[] = [];
  if (catalog.style !== null) {
    sections.push(['### Style', catalog.style].join('\n'));
  }
  const terms = catalog.terms.filter((term) => term.enabled);
  if (terms.length > 0) {
    sections.push(
      ['### Terms', ...terms.map((term) => `${term.source} → ${term.target}`)].join('\n'),
    );
  }
  if (catalog.notes.length > 0) {
    sections.push(['### Notes', ...catalog.notes].join('\n'));
  }
  if (sections.length === 0) {
    return '';
  }
  return ['## Translation rules', ...sections].join('\n\n');
}
