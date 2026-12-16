import { browser } from 'wxt/browser';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { episodeBody, kakuyomuAdapter } from '@/adapters/kakuyomu';
import { createPanel } from '@/content/panel';
import { createSession } from '@/content/session';
import { type Reply, ReplySchema, type Request } from '@/messaging/protocol';
import { chromeStorageArea } from '@/storage/area';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { createSettingsStore } from '@/storage/settings';

export default defineContentScript({
  matches: ['https://kakuyomu.jp/works/*/episodes/*'],
  async main(ctx) {
    if (!kakuyomuAdapter.match(location.href)) {
      return;
    }
    const area = chromeStorageArea(browser.storage.local);
    const stores = {
      settings: createSettingsStore(area),
      catalogs: createCatalogStore(area),
      episodes: createEpisodeStore(area),
    };
    const saved = await stores.settings.read();
    const session = createSession({
      episode: kakuyomuAdapter.parse(document),
      stores,
      initialView: saved?.view ?? 'bilingual',
      async send(request: Request): Promise<Reply> {
        const reply: unknown = await browser.runtime.sendMessage(request);
        return ReplySchema.parse(reply);
      },
    });
    const ui = await createShadowRootUi(ctx, {
      name: 'bunkodeck-panel',
      position: 'inline',
      anchor: 'body',
      onMount(container) {
        const panel = createPanel({
          actions: session.actions,
          initialView: session.initialView,
          original: episodeBody(document),
        });
        session.attach(panel);
        container.append(panel.element);
        return panel;
      },
    });
    ui.mount();
  },
});
