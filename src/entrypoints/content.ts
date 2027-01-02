import '@/schemas/zod';
import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { findSiteAdapterEntry } from '@/adapters/registry';
import { isBlankText } from '@/domain/text';
import { episodeParagraphs } from '@/domain/translation';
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
import { shapeEpisode } from '@/pipeline/episode';
import { chromeStorageArea } from '@/storage/area';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { createSettingsReader } from '@/storage/settings';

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
      // A Narou work page without an episode body is a table of contents (TR-103).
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
    const sourceElements = entry.readSourceElements(document, episode.episodeId);
    const blankSources = new Set(
      episodeParagraphs(episode)
        .filter((paragraph) => isBlankText(paragraph.text))
        .map((paragraph) => paragraph.id),
    );
    if (isBlankText(episode.episodeTitle.text)) {
      blankSources.add(episode.episodeTitle.id);
    }
    const firstBodyParagraph = episode.body[0];
    const inPage = createInPageTranslation({
      host: (id) => sourceElements.get(id) ?? null,
      blankSources,
      titleId: episode.episodeTitle.id,
      readingColumn: () =>
        firstBodyParagraph === undefined
          ? body
          : (sourceElements.get(firstBodyParagraph.id)?.parentElement ?? body),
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
