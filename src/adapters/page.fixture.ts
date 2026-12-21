import { Window } from 'happy-dom';

/**
 * Builds the page builder of one adapter's tests: a document with `html` at
 * `url`, defaulted to the adapter's valid episode URL. happy-dom implements the
 * DOM interface at runtime, but its TypeScript types are structurally narrower.
 */
export function createPageBuilder(defaultUrl: string): (html: string, url?: string) => Document {
  return (html, url = defaultUrl) => {
    const window = new Window({ url });
    window.document.write(html);
    window.document.close();
    return window.document as unknown as Document;
  };
}
