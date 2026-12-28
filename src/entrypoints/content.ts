import '@/schemas/zod';
import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { findSiteAdapterEntry } from '@/adapters/registry';
import { isBlankText } from '@/domain/text';
import '@/content/in-page.css';
import { createInPageTranslation } from '@/content/in-page';
import { createSession } from '@/content/session';
import { touchesWatchedKey } from '@/content/session-context';
import {
  parseSessionRequest,
  type WorkerReply,
  WorkerReplySchema,
  type WorkerRequest,
} from '@/messaging/protocol';
import { respondTo } from '@/messaging/respond';
import { shapeEpisode } from '@/pipeline/paragraph';
import { chromeStorageArea } from '@/storage/area';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { createSettingsReader } from '@/storage/settings';

/** The 0-based document index at the end of a paragraph ID, which is `episodeId:index` (TR-11). */
function paragraphIndex(id: string): number {
  return Number(id.slice(id.lastIndexOf(':') + 1));
}

export default defineContentScript({
  matches: [
    'https://kakuyomu.jp/works/*/episodes/*',
    'https://ncode.syosetu.com/*',
    'https://novel18.syosetu.com/*',
  ],
  async main() {
    const entry = findSiteAdapterEntry(location.href);
    if (entry === null) {
      return;
    }
    const body = entry.readBodyElement(document);
    if (body === null) {
      // A Narou work page without an episode body is a table of contents (TR-10).
      if (entry.readPageKind(document) === 'work') {
        browser.runtime.onMessage.addListener(
          respondTo({
            parse: parseSessionRequest,
            handle: () => Promise.resolve({ type: 'pageUnsupported' }),
          }),
        );
      }
      return;
    }
    const episode = shapeEpisode(entry.adapter.parse(document));
    const area = chromeStorageArea(browser.storage.local);
    const stores = {
      settings: createSettingsReader(area),
      catalogs: createCatalogStore(area),
      episodes: createEpisodeStore(area),
    };
    // A corrupt settings record is reported by the session's first context refresh (FR-STOR-01, TR-44).
    const saved = await stores.settings.read().catch(() => null);
    const session = createSession({
      episode,
      stores,
      initialView: saved?.view ?? 'bilingual',
      url: location.href,
      watch(keys, listener) {
        const onChanged = (
          changes: Record<string, { newValue?: unknown }>,
          areaName: string,
        ): void => {
          if (areaName === 'local' && touchesWatchedKey(keys, Object.keys(changes))) {
            const removed = Object.entries(changes)
              .filter(([, change]) => change.newValue === undefined)
              .map(([key]) => key);
            listener(removed);
          }
        };
        browser.storage.onChanged.addListener(onChanged);
        return () => browser.storage.onChanged.removeListener(onChanged);
      },
      async send(request: WorkerRequest): Promise<WorkerReply> {
        const reply: unknown = await browser.runtime.sendMessage(request);
        return WorkerReplySchema.parse(reply);
      },
    });
    const paragraphElements = entry.readParagraphElements(document);
    const blankSources = new Set(
      episode.paragraphs
        .filter((paragraph) => isBlankText(paragraph.text))
        .map((paragraph) => paragraph.id),
    );
    const inPage = createInPageTranslation({
      host: (id) => paragraphElements[paragraphIndex(id)] ?? null,
      body,
      blankSources,
      initialView: session.initialView,
    });
    session.attach(inPage);
    document.body.append(inPage.element);
    browser.runtime.onMessage.addListener(
      respondTo({
        parse: parseSessionRequest,
        handle: (request) => session.handle(request),
      }),
    );
    await session.load();
  },
});
