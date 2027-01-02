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
  let body: string | null = null;
  await expect
    .poll(async () => {
      const call = (await providerCalls(context)).find((entry) => entry.body !== null);
      body = call?.body ?? null;
      return body;
    })
    .not.toBeNull();
  const content = JSON.parse(body ?? '') as { messages: Array<{ content: string }> };
  return content.messages[0]?.content ?? '';
}

// FR-CAT-02, FR-CAT-12, FR-CAT-13, FR-CAT-14, FR-CAT-04, TR-14, TR-15: the open work's catalog reaches the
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

  expect(prompt).toContain('沉穩的敘事風格');
  expect(prompt).toContain('勇者');
  expect(prompt).toContain('勇士');
  expect(prompt).toContain('魔法');
  expect(prompt).toContain('主角語氣冷淡');
  const style = prompt.indexOf('沉穩的敘事風格');
  const firstTerm = prompt.indexOf('勇者');
  const firstTarget = prompt.indexOf('勇士');
  const secondTerm = prompt.indexOf('魔法');
  const notes = prompt.indexOf('主角語氣冷淡');
  expect(style).toBeGreaterThan(-1);
  expect(firstTerm).toBeGreaterThan(style);
  expect(firstTarget).toBeGreaterThan(firstTerm);
  expect(secondTerm).toBeGreaterThan(firstTarget);
  expect(notes).toBeGreaterThan(secondTerm);
});

// FR-CAT-04, FR-CAT-09, FR-CAT-15, TR-133: a catalog of another work or of another site never applies.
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

  expect(prompt).not.toContain('別作品風格');
  expect(prompt).not.toContain('別網站風格');
  expect(prompt).not.toContain('別作品備註');
  expect(prompt).not.toContain('別網站備註');
  expect(prompt).not.toContain('別作品');
  expect(prompt).not.toContain('別網站');
});

// FR-CAT-06, FR-CAT-09, TR-133: a work with no catalog inherits the saved default style.
test('TestEffectiveStyle_NoCatalog_Inherited_DefaultUsed', async ({ extensionContext }) => {
  await seed(extensionContext, { settingsRecord: settings('預設風格') });
  const tabId = await openTab(extensionContext);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const prompt = await promptOf(extensionContext);

  expect(prompt).toContain('預設風格');
});

// FR-CAT-06, FR-CAT-09, TR-133: a catalog without style inherits the default style.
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

  expect(prompt).toContain('預設風格');
});

// FR-CAT-09, TR-133: a catalog's own style replaces the default.
test('TestEffectiveStyle_CatalogWithStyle_Resolved_OwnStyleWins', async ({ extensionContext }) => {
  await seed(extensionContext, {
    catalogs: [openCatalog],
    settingsRecord: settings('預設風格'),
  });
  const tabId = await openTab(extensionContext);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const prompt = await promptOf(extensionContext);

  expect(prompt).toContain('沉穩的敘事風格');
  expect(prompt).not.toContain('預設風格');
});

// FR-CAT-06, TR-133: without a settings record the shipped style is the default.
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

  expect(prompt).toContain('請將日本網路小說的散文翻譯成**自然、道地的臺灣繁體中文**');
});
