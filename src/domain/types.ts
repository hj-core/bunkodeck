/** The providers the extension supports, in support order. */
export type ProviderId =
  | 'opencode-go'
  | 'opencode-zen'
  | 'gemini'
  | 'openai'
  | 'anthropic';

/** One piece of a paragraph: plain text, or a base with its ruby reading. */
export type ParagraphPart =
  | { kind: 'text'; text: string }
  | { kind: 'ruby'; base: string; reading: string };

/** One body paragraph of an episode. */
export interface Paragraph {
  /** The episode ID, a separator and the 0-based document index. A divider has no ID. */
  id: string;
  /** The Japanese source, kept as parts so a ruby pair survives to prompt assembly. */
  parts: ParagraphPart[];
}

/** An episode read from a supported page. */
export interface Episode {
  workId: string;
  episodeId: string;
  title: string;
  paragraphs: Paragraph[];
}
