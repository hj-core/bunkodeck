import type { Episode } from './types';

/** Reads one supported novel site into the domain model. */
export interface SiteAdapter {
  match(url: string): boolean;
  parse(document: Document): Episode;
}

/** One provider request: the model and the assembled prompt. */
export interface ProviderRequest {
  model: string;
  prompt: string;
}

/** One translated paragraph, identified by its paragraph ID. */
export interface TranslatedParagraph {
  id: string;
  text: string;
}

/** A provider reply carrying one entry per translated paragraph. */
export interface ProviderReply {
  translations: TranslatedParagraph[];
}

/** Translates one prompt through a provider. */
export interface Provider {
  translate(request: ProviderRequest): Promise<ProviderReply>;
}
