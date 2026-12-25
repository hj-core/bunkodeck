import { fileURLToPath } from 'node:url';
import type { BrowserContext } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  installProviderMock,
  openEpisode,
  providerCalls,
  seedStorage,
  sendToTab,
  tabIdOf,
} from './harness';

const kakuyomuFixture = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const apiKey = 'sk-test-0123456789';

/** A stored catalog record. */
interface CatalogSeed {
  site: string;
  workId: string;
  name: string;
  style: string | null;
  terms: Array<[string, string]>;
  notes: string | null;
}

/** The catalog of the open work. */
const openCatalog: CatalogSeed = {
  site: 'kakuyomu',
  workId: '1',
  name: '作品一',
  style: '沉穩的敘事風格',
  terms: [
    ['勇者', '勇士'],
    ['魔法', '魔法'],
  ],
  notes: '主角語氣冷淡',
};

/** A settings record with this default style. */
function settings(defaultStyle: string | null): Record<string, unknown> {
  return {
    version: 2,
    view: 'bilingual',
    activeModel: { provider: 'opencode-go', model: 'mock-model' },
    defaultStyle,
  };
}

/** Seeds a key, the given settings and catalogs. */
async function seed(
  context: BrowserContext,
  options: { catalogs?: CatalogSeed[]; settingsRecord?: Record<string, unknown> } = {},
): Promise<void> {
  const items: Record<string, unknown> = {
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  };
  if (options.settingsRecord !== undefined) {
    items.settings = options.settingsRecord;
  }
  for (const catalog of options.catalogs ?? []) {
    items[`catalog:${catalog.site}:${catalog.workId}`] = {
      version: 3,
      ...catalog,
      updatedAtMs: 1,
    };
  }
  await seedStorage(context, items);
}

/** Opens the episode and returns its tab ID. */
async function openTab(context: BrowserContext): Promise<number> {
  await installProviderMock(context, { replies: [{ kind: 'translate' }] });
  await openEpisode(context, { url: kakuyomuUrl, fixture: kakuyomuFixture });
  return tabIdOf(context, kakuyomuUrl);
}

/** The prompt of the first translation request (the model list has no body). */
async function promptOf(context: BrowserContext): Promise<string> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const call = (await providerCalls(context)).find((entry) => entry.body !== null);
    if (call?.body !== null && call?.body !== undefined) {
      const body = JSON.parse(call.body) as { messages: Array<{ content: string }> };
      return body.messages[0]?.content ?? '';
    }
    if (Date.now() > deadline) {
      throw new Error('missing provider request body');
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

// FR-CAT-02, FR-CAT-03, FR-CAT-04, TR-14, TR-15: the open work's catalog reaches the
// prompt with its style, every term in stored order and its notes.
test('TestSerializeCatalog_OpenWorkCatalog_Sent_WithStyleTermsAndNotes', async ({
  extensionContext,
}) => {
  await seed(extensionContext, {
    catalogs: [openCatalog],
    settingsRecord: settings(null),
  });
  const tabId = await openTab(extensionContext);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const prompt = await promptOf(extensionContext);

  expect(prompt).toContain('## Translation rules');
  expect(prompt).toContain(`### Style\n${openCatalog.style}`);
  expect(prompt).toContain('### Terms\n勇者 → 勇士\n魔法 → 魔法');
  expect(prompt).toContain(`### Notes\n${openCatalog.notes}`);
  const style = prompt.indexOf('### Style');
  const terms = prompt.indexOf('### Terms');
  const notes = prompt.indexOf('### Notes');
  expect(style).toBeGreaterThan(-1);
  expect(terms).toBeGreaterThan(style);
  expect(notes).toBeGreaterThan(terms);
});

// FR-CAT-04, FR-CAT-06, TR-50: a catalog of another work or of another site never
// applies, and a null default leaves no rules section.
test('TestSerializeCatalog_OtherWorkOrSite_NotSent_WithNoDefault', async ({ extensionContext }) => {
  await seed(extensionContext, {
    catalogs: [
      {
        ...openCatalog,
        workId: '999',
        style: '別作品風格',
        terms: [['別作品', '別作品']],
        notes: '別作品備註',
      },
      {
        ...openCatalog,
        site: 'narou',
        style: '別網站風格',
        terms: [['別網站', '別網站']],
        notes: '別網站備註',
      },
    ],
    settingsRecord: settings(null),
  });
  const tabId = await openTab(extensionContext);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const prompt = await promptOf(extensionContext);

  expect(prompt).not.toContain('## Translation rules');
  expect(prompt).not.toContain('別作品風格');
  expect(prompt).not.toContain('別網站風格');
  expect(prompt).not.toContain('別作品備註');
  expect(prompt).not.toContain('別網站備註');
  expect(prompt).not.toContain('別作品');
  expect(prompt).not.toContain('別網站');
});

// FR-CAT-06, TR-50: a work with no catalog inherits the saved default style.
test('TestEffectiveStyle_NoCatalog_Inherited_DefaultUsed', async ({ extensionContext }) => {
  await seed(extensionContext, { settingsRecord: settings('預設風格') });
  const tabId = await openTab(extensionContext);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const prompt = await promptOf(extensionContext);

  expect(prompt).toContain('### Style\n預設風格');
  expect(prompt).not.toContain('### Terms');
  expect(prompt).not.toContain('### Notes');
});

// FR-CAT-06, TR-50: a catalog without style inherits the default style.
test('TestEffectiveStyle_CatalogWithoutStyle_Inherited_DefaultUsed', async ({
  extensionContext,
}) => {
  await seed(extensionContext, {
    catalogs: [{ ...openCatalog, style: null }],
    settingsRecord: settings('預設風格'),
  });
  const tabId = await openTab(extensionContext);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const prompt = await promptOf(extensionContext);

  expect(prompt).toContain('### Style\n預設風格');
});

// FR-CAT-06, TR-50: a catalog's own style replaces the default.
test('TestEffectiveStyle_CatalogWithStyle_Resolved_OwnStyleWins', async ({ extensionContext }) => {
  await seed(extensionContext, {
    catalogs: [openCatalog],
    settingsRecord: settings('預設風格'),
  });
  const tabId = await openTab(extensionContext);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const prompt = await promptOf(extensionContext);

  expect(prompt).toContain(`### Style\n${openCatalog.style}`);
  expect(prompt).not.toContain('預設風格');
});

// FR-CAT-06, TR-50: without a settings record the shipped style is the default.
test('TestEffectiveStyle_NoSettingsRecord_Resolved_ShippedStyle', async ({ extensionContext }) => {
  await seed(extensionContext);
  const tabId = await openTab(extensionContext);
  await sendToTab(extensionContext, tabId, {
    type: 'setSelection',
    selectedProvider: 'opencode-go',
    activeModel: { provider: 'opencode-go', model: 'mock-model' },
  });
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const prompt = await promptOf(extensionContext);

  expect(prompt).toContain('### Style\nTranslate Japanese web novel prose into');
});
