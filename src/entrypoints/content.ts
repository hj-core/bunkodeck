import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { episodeBody, episodeParagraphs, kakuyomuAdapter } from '@/adapters/kakuyomu';
import { createPanel } from '@/content/panel';
import { createSession } from '@/content/session';
import { type Reply, ReplySchema, type Request } from '@/messaging/protocol';
import { chromeStorageArea } from '@/storage/area';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { createSettingsStore } from '@/storage/settings';

export default defineContentScript({
  matches: ['https://kakuyomu.jp/works/*/episodes/*'],
  async main() {
    if (!kakuyomuAdapter.match(location.href)) {
      return;
    }
    const episode = kakuyomuAdapter.parse(document);
    const area = chromeStorageArea(browser.storage.local);
    const stores = {
      settings: createSettingsStore(area),
      catalogs: createCatalogStore(area),
      episodes: createEpisodeStore(area),
    };
    const saved = await stores.settings.read();
    const session = createSession({
      episode,
      stores,
      initialView: saved?.view ?? 'bilingual',
      async send(request: Request): Promise<Reply> {
        const reply: unknown = await browser.runtime.sendMessage(request);
        return ReplySchema.parse(reply);
      },
    });
    const paragraphs = episodeParagraphs(document);
    const panel = createPanel({
      host: (id) => paragraphs[Number(id.slice(id.lastIndexOf(':') + 1))] ?? null,
      body: episodeBody(document),
      initialView: session.initialView,
    });
    session.attach(panel);
    document.body.append(panel.element);
    browser.runtime.onMessage.addListener((message: unknown) => session.handle(message));
    await session.load();
  },
});
