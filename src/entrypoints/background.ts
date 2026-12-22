import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { badgeColor, badgeText } from '@/background/badge';
import { handleMessage, type MessageDeps } from '@/background/handlers';
import { WorkerRequestSchema } from '@/messaging/protocol';
import { respondTo } from '@/messaging/respond';
import { createProviderGateway } from '@/providers/registry';
import { chromeStorageArea } from '@/storage/area';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { createSettingsStore, readApiKey } from '@/storage/settings';
import { createStorageUsageStore } from '@/storage/usage';

export default defineBackground(() => {
  const area = chromeStorageArea(browser.storage.local);
  const deps: MessageDeps = {
    settings: createSettingsStore(area),
    catalogs: createCatalogStore(area),
    episodes: createEpisodeStore(area),
    usage: createStorageUsageStore(area),
    providers: createProviderGateway({
      readApiKey: (provider) => readApiKey(area, provider),
      fetch: (input, init) => fetch(input, init),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }),
    async openOptions() {
      await browser.runtime.openOptionsPage();
    },
    setBadge(state, tabId) {
      browser.action.setBadgeText({ text: badgeText(state), tabId });
      browser.action.setBadgeBackgroundColor({ color: badgeColor(state), tabId });
      return Promise.resolve();
    },
  };
  browser.runtime.onMessage.addListener(
    respondTo({
      match: (message) => WorkerRequestSchema.safeParse(message).success,
      handle: (message, sender) => handleMessage(message, deps, sender.tab?.id),
    }),
  );
});
