import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test, workerOf } from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  providerCalls,
  readStorage,
  releaseProviderGate,
  releaseTabMessages,
  seedStorage,
  sendToTab,
  tabIdOf,
  waitForProviderCalls,
} from './harness';

const kakuyomuFixture = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const translationKey = 'translation:kakuyomu:1:2';
const apiKey = 'sk-test-0123456789';

/** The settings the tab starts from. */
const settings = {
  version: 2,
  view: 'bilingual',
  activeModel: { provider: 'opencode-go', model: 'mock-model' },
  defaultStyle: null,
};

/** The stored translation the export case uses. */
const storedTranslation = {
  version: 3,
  site: 'kakuyomu',
  workId: '1',
  episodeId: '2',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  paragraphs: [{ id: '2:0', text: 'これは測試訳です。' }],
  sourceFingerprint: null,
  updatedAtMs: 1,
};

/** Seeds a key and a model. */
async function seedKeyAndModel(context: BrowserContext): Promise<void> {
  await seedStorage(context, {
    settings,
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
}

/** Checks the export controls split their row into equal columns. */
async function expectExportRowLayout(popup: Page): Promise<void> {
  const row = popup.locator('.export-row');
  await expect(row).toBeVisible();
  const buttons = row.getByRole('button');
  await expect(buttons).toHaveCount(2);
  const [rowBox, firstBox, secondBox] = await Promise.all([
    row.boundingBox(),
    buttons.nth(0).boundingBox(),
    buttons.nth(1).boundingBox(),
  ]);
  if (rowBox === null || firstBox === null || secondBox === null) {
    throw new Error('missing export row');
  }
  const gap = await row.evaluate((element) => parseFloat(getComputedStyle(element).columnGap));
  expect(Math.abs(firstBox.width - secondBox.width)).toBeLessThan(1);
  expect(Math.abs(firstBox.x - rowBox.x)).toBeLessThan(1);
  expect(Math.abs(secondBox.x + secondBox.width - (rowBox.x + rowBox.width))).toBeLessThan(1);
  expect(Math.abs(firstBox.width + gap + secondBox.width - rowBox.width)).toBeLessThan(1);
}

/** Opens an arbitrary page from this HTML. */
async function openPage(context: BrowserContext, url: string, html: string): Promise<Page> {
  const page = await context.newPage();
  await page.route(url, (route) => route.fulfill({ body: html, contentType: 'text/html' }));
  await page.goto(url);
  return page;
}

// FR-UI-02, TR-31: the popup shows its loading state while it reads the tab.
test('TestPopup_Loading_Opened_BusyThenReady', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, {
    target: page,
    gateTabMessages: true,
  });

  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'true');
  await expect(popup.locator('main p[aria-hidden="true"]')).toHaveText('…');
  await releaseTabMessages(popup);
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(popup.locator('main p[aria-hidden="true"]')).toHaveCount(0);
});

// FR-UI-01, FR-UI-02: the view switch is one labelled group and the progress is a status.
test('TestPopup_Episode_Opened_GroupLabelAndProgressRole', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });

  const group = popup.getByRole('group', { name: '顯示模式' });
  await expect(group).toBeVisible();
  await expect(group.getByRole('button')).toHaveCount(3);
  await expect(popup.getByText(/翻譯進度/)).toHaveAttribute('role', 'status');
  // The body is capped, its labels are flex rows and its rows are centred.
  await expect(popup.locator('main')).toHaveCSS('max-width', '384px');
  await expect(popup.locator('label').first()).toHaveCSS('display', 'flex');
  await expect(popup.locator('.row').first()).toHaveCSS('align-items', 'center');
});

// FR-UI-01, FR-UI-02, TR-31: popup sections are in order, select starts align, and full-width controls span their sections.
test('TestPopup_Episode_Opened_SectionsAlignedAndFullWidth', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.locator('main h2')).toHaveText([
    '顯示模式',
    '模型',
    '翻譯',
    '譯文規則',
    '儲存空間',
    '設定',
  ]);

  const section = (name: string) =>
    popup.locator('section').filter({ has: popup.getByRole('heading', { name }) });
  const [providerBox, modelBox] = await Promise.all([
    section('模型').getByLabel('服務提供者').boundingBox(),
    section('模型').getByLabel('模型').boundingBox(),
  ]);
  expect(providerBox?.x).toBe(modelBox?.x);

  const primaryBox = await popup.getByRole('button', { name: '翻譯此章節' }).boundingBox();
  const translationBox = await section('翻譯').boundingBox();
  expect(Math.abs((primaryBox?.width ?? 0) - (translationBox?.width ?? 0))).toBeLessThan(1);
  const catalogBox = await section('譯文規則')
    .getByRole('button', { name: '建立譯文規則' })
    .boundingBox();
  const catalogSectionBox = await section('譯文規則').boundingBox();
  expect(Math.abs((catalogBox?.width ?? 0) - (catalogSectionBox?.width ?? 0))).toBeLessThan(1);
  await expect(popup.getByRole('button', { name: '匯出 HTML' })).toBeDisabled();
  await expect(popup.getByRole('button', { name: '匯出 Markdown' })).toBeDisabled();
  await expectExportRowLayout(popup);
});

// FR-SITE-01, TR-31: another page shows C-15.
test('TestPopup_UnsupportedPage_Opened_ShowsC15', async ({ extensionContext }) => {
  const page = await openPage(
    extensionContext,
    'https://example.com/',
    '<html><body><p>other</p></body></html>',
  );
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('status')).toHaveText('不支援此頁面。');
});

// FR-SITE-01, TR-31: a supported page whose content script does not answer shows C-12 as an alert.
test('TestPopup_SupportedPageWithoutAnswer_Opened_ShowsC12', async ({ extensionContext }) => {
  const page = await openPage(
    extensionContext,
    kakuyomuUrl,
    '<html><body><p>no episode body</p></body></html>',
  );
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('alert')).toHaveText('翻譯失敗，請稍後再試。');
  await expect(popup.getByRole('alert')).toHaveClass(/error/);
});

// FR-SITE-01, TR-06, TR-31: a matched work TOC page shows C-15, not C-12.
test('TestPopup_NarouWorkTOCPage_Opened_ShowsC15', async ({ extensionContext }) => {
  const page = await openPage(
    extensionContext,
    'https://ncode.syosetu.com/n1234ab/',
    '<html><body><h1 class="p-novel__title">作品名</h1></body></html>',
  );
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('status')).toHaveText('不支援此頁面。');
});

// FR-KEY-04, TR-38: with no key the popup shows C-27, keeps Translate disabled and
// opens no options page.
test('TestPopup_NoKey_Opened_ShowsC27AndDisabledTranslate', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { settings });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const modelSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '模型' }) });
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(modelSection.getByText('請先設定 API 金鑰。')).toHaveAttribute('role', 'status');
  await expect(modelSection.locator(':scope > *').last()).toHaveText('請先設定 API 金鑰。');
  await expect(translationSection.getByText('請先設定 API 金鑰。')).toHaveCount(0);
  const provider = popup.getByLabel('服務提供者');
  await expect(provider).toBeEnabled();
  await expect(provider.locator('option')).toHaveText(['未選擇']);
  await expect(popup.getByLabel('模型')).toBeDisabled();
  const translate = popup.getByRole('button', { name: '翻譯此章節' });
  await expect(translate).toBeDisabled();
  const pageCount = extensionContext.pages().length;
  await translate.dispatchEvent('click');
  await popup.waitForTimeout(200);
  expect(extensionContext.pages().length).toBe(pageCount);
  expect(await providerCalls(extensionContext)).toHaveLength(0);
});

// FR-KEY-05: 未選擇 clears the tab's provider and model selection.
test('TestPopup_ProviderUnset_Chosen_Cleared', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const provider = popup.getByLabel('服務提供者');
  await expect(provider).toHaveValue('opencode-go');

  await provider.selectOption('');
  await expect(provider).toHaveValue('');
  await expect(popup.getByLabel('模型')).toHaveValue('');
  await expect(popup.getByLabel('模型')).toBeDisabled();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
    state: { selectedProvider: unknown; activeModel: unknown };
  };
  expect(state.state.selectedProvider).toBeNull();
  expect(state.state.activeModel).toBeNull();
});

// FR-KEY-05: a keyed provider with a successful empty list stays selected, shows no error,
// enables a blank model select and disables translation.
test('TestPopup_ProviderEmptyList_Chosen_SelectedBlankWithoutError', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    'key:gemini': 'sk-gemini-0123456789',
    'keyHint:gemini': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], models: [] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const provider = popup.getByLabel('服務提供者');
  await expect(provider).toHaveValue('opencode-go');

  await provider.selectOption('gemini');
  await expect(provider).toHaveValue('gemini');
  await expect(popup.getByRole('alert')).toHaveCount(0);
  const model = popup.getByLabel('模型');
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('');
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
    state: { selectedProvider: unknown; activeModel: unknown };
  };
  expect(state.state.selectedProvider).toBe('gemini');
  expect(state.state.activeModel).toBeNull();
});

// TR-44, D-7: a new provider selection whose list read hits a corrupt key keeps the
// attempted provider with no model, disables its model select and shows C-43 on the model section.
test('TestPopup_ModelListStorageError_Chosen_KeepsStorageAlert', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    'key:gemini': 42,
    'keyHint:gemini': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const provider = popup.getByLabel('服務提供者');
  await expect(provider).toHaveValue('opencode-go');

  await provider.selectOption('gemini');
  await expect(provider).toHaveValue('gemini');
  await expect(popup.getByRole('alert')).toHaveText(
    'key:gemini無法讀取（value: invalid_type），已略過。',
  );
  await expect(popup.getByLabel('模型')).toBeDisabled();
  await expect(popup.getByLabel('模型')).toHaveValue('');
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
});

// FR-KEY-05, TR-21, D-9: a successful changed list omitting the active model clears the
// tab's active model, keeps the provider and leaves the stored default unchanged.
test('TestPopup_ModelListChanged_Opened_ClearsUnavailableActiveModel', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'removed-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: ['mock-model'],
  });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const provider = popup.getByLabel('服務提供者');
  await expect(provider).toHaveValue('opencode-go');
  const model = popup.getByLabel('模型');
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('');
  const modelValues = await model
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  expect(modelValues).toEqual(['', 'mock-model']);
  await expect(popup.getByRole('alert')).toHaveCount(0);
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
    state: { selectedProvider: unknown; activeModel: unknown };
  };
  expect(state.state.selectedProvider).toBe('opencode-go');
  expect(state.state.activeModel).toBeNull();
  expect((await readStorage(extensionContext)).settings).toMatchObject({
    activeModel: { provider: 'opencode-go', model: 'removed-model' },
  });
});

// FR-KEY-01, FR-KEY-03, FR-KEY-05, TR-24: key hint changes update live presence, deletion
// clears an affected open tab selection, and a later key save does not re-seed it.
test('TestPopup_KeyDeleted_Live_ClearsSelectionAndPresence', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    'key:gemini': 'sk-gemini-0123456789',
    'keyHint:gemini': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const provider = popup.getByLabel('服務提供者');
  await expect(provider).toHaveValue('opencode-go');
  await expect(provider.locator('option')).toHaveText([
    '未選擇',
    'opencode-go',
    'opencode-zen',
    'gemini',
  ]);

  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await workerOf(extensionContext).evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { local: { remove(keys: string[]): Promise<void> } } };
    };
    await chrome.storage.local.remove(['key:opencode', 'keyHint:opencode']);
  });
  await expect
    .poll(async () => {
      const reply = (await sendToTab(extensionContext, tabId, {
        type: 'readSessionState',
      })) as {
        state: {
          selectedProvider: unknown;
          activeModel: unknown;
          keyHints: { opencode: { present: boolean } };
        };
      };
      return `${String(reply.state.selectedProvider)}/${String(reply.state.activeModel)}/${String(reply.state.keyHints.opencode.present)}`;
    })
    .toBe('null/null/false');

  await expect(provider).toHaveValue('');
  await expect(provider.locator('option')).toHaveText(['未選擇', 'gemini']);
  await expect(popup.getByLabel('模型')).toBeDisabled();
  await expect(popup.getByLabel('模型')).toHaveValue('');
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();

  await seedStorage(extensionContext, {
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await expect
    .poll(async () => {
      const reply = (await sendToTab(extensionContext, tabId, {
        type: 'readSessionState',
      })) as { state: { keyHints: { opencode: { present: boolean } } } };
      return reply.state.keyHints.opencode.present;
    })
    .toBe(true);
  await expect(provider).toHaveValue('');
  await expect(provider.locator('option')).toHaveText([
    '未選擇',
    'opencode-go',
    'opencode-zen',
    'gemini',
  ]);
});

// FR-ERR-01, TR-21: an invalid key list failure shows C-13 in the popup and
// keeps the existing provider and active model while disabling translation.
test('TestPopup_ModelListInvalidKey_Opened_ShowsC13', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  await workerOf(extensionContext).evaluate(() => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/v1/models')) {
        return new Response('{}', { status: 401 });
      }
      return original(input, init);
    };
  });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const modelSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '模型' }) });
  await expect(modelSection.getByRole('alert')).toHaveText('API 金鑰無效。');
  await expect(popup.getByLabel('服務提供者')).toHaveValue('opencode-go');
  await expect(popup.getByLabel('模型')).toHaveValue('mock-model');
  await expect(popup.getByLabel('模型')).toBeDisabled();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
});

// TR-31: the primary control shows Stop while a run is in flight and Translate once it stops.
test('TestPopup_RunInFlight_Opened_StopPrimary', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  const popup = await openPopup(extensionContext, { target: page });
  const stop = popup.getByRole('button', { name: '停止翻譯' });
  await expect(stop).toBeVisible();
  await expect(stop).toBeEnabled();
  await expect(popup.getByRole('button', { name: '重新翻譯' })).toHaveCount(0);
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toHaveCount(0);

  await stop.click();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeVisible();
});

// TR-31: while a finished run still writes, the primary control is disabled and Stop is not shown.
test('TestPopup_FinishingState_Opened_PrimaryDisabled', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeEnabled();

  await popup.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        tabs: {
          sendMessage(tabId: number, message: { type?: string }): Promise<unknown>;
        };
      };
    };
    const tabs = chrome.tabs;
    const original = tabs.sendMessage.bind(tabs);
    tabs.sendMessage = async (tabId, message) => {
      const reply = await original(tabId, message);
      if (message.type === 'readSessionState') {
        const state = reply as {
          type: string;
          state: { phase: string };
        };
        return {
          ...state,
          state: { ...state.state, phase: 'finishing' },
        };
      }
      return reply;
    };
  });
  await popup.getByRole('button', { name: '僅原文' }).click();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
  await expect(popup.getByRole('button', { name: '停止翻譯' })).toHaveCount(0);
  await expect(popup.getByRole('button', { name: '重新翻譯' })).toHaveCount(0);
});

// FR-CACHE-04, FR-EXPORT-01, FR-EXPORT-03, TR-31: with a stored translation the primary
// control is Refresh, the export row and C-16 sit in the translation section, and a
// catalog shows its name with an edit button.
test('TestPopup_StoredTranslation_Opened_RefreshExportAndCatalog', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    [translationKey]: storedTranslation,
    'catalog:kakuyomu:1': {
      version: 3,
      site: 'kakuyomu',
      workId: '1',
      name: '作品',
      style: null,
      terms: [],
      notes: null,
      updatedAtMs: 1,
    },
  });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('button', { name: '重新翻譯' })).toBeEnabled();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toHaveCount(0);
  await expect(popup.getByRole('button', { name: '停止翻譯' })).toHaveCount(0);

  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('button', { name: '匯出 HTML' })).toBeEnabled();
  await expect(translationSection.getByRole('button', { name: '匯出 Markdown' })).toBeEnabled();
  await expect(translationSection.getByText('匯出內容僅供個人閱讀使用。')).toBeVisible();
  await expectExportRowLayout(popup);

  const catalogSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '譯文規則' }) });
  await expect(catalogSection.getByText('作品')).toBeVisible();
  await expect(catalogSection.getByRole('button', { name: '編輯' })).toBeVisible();
  await expect(catalogSection.getByRole('button', { name: '建立譯文規則' })).toHaveCount(0);
});

// FR-UI-01, FR-UI-02, TR-31: a failed popup action reports C-12 in an alert.
test('TestPopup_FailedAction_Clicked_ShowsRequestError', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeVisible();

  await popup.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        tabs: {
          sendMessage(tabId: number, message: { type?: string }): Promise<unknown>;
        };
      };
    };
    const tabs = chrome.tabs;
    const original = tabs.sendMessage.bind(tabs);
    tabs.sendMessage = async (tabId, message) => {
      if (message.type === 'startRun') {
        throw new Error('no receiver');
      }
      return original(tabId, message);
    };
  });
  await popup.getByRole('button', { name: '翻譯此章節' }).click();
  await expect(popup.getByRole('alert')).toHaveText('翻譯失敗，請稍後再試。');
});

// FR-ERR-02, FR-UI-02: the refusal summary is a status line.
test('TestPopup_RefusedRun_Opened_ShowsRefusalStatus', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'refuse' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml([0, 1, 2, 3, 4].map(() => 'あ'.repeat(500))),
  });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(0);
  await expect
    .poll(async () => {
      const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
        state: { phase: string };
      };
      return state.state.phase;
    })
    .toBe('idle');

  const popup = await openPopup(extensionContext, { target: page });
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByText('此段無法翻譯。')).toHaveAttribute('role', 'status');
});

// FR-STOR-01, TR-31, TR-44: an unreadable stored record is reported in an alert.
test('TestPopup_CorruptTranslation_Opened_ShowsStorageAlert', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { [translationKey]: { version: 99 } });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });

  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('alert')).toContainText(translationKey);
  await expect(translationSection.getByRole('alert')).toContainText('無法讀取');
});

// FR-STOR-01, TR-31, TR-44: a corrupt settings record does not stop the episode tab.
test('TestPopup_CorruptSettings_Opened_ShowsStorageAlertAndEpisode', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { settings: { version: 99 } });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('alert')).toContainText('settings');
  await expect(popup.getByRole('alert')).toContainText('無法讀取');
});

// FR-UI-01, FR-UI-02, TR-31: a failed export reports C-12 in an alert.
test('TestPopup_ClosedTab_ExportClicked_ShowsExportError', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, { [translationKey]: storedTranslation });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.getByRole('button', { name: '匯出 HTML' })).toBeEnabled();

  await page.close();
  await popup.getByRole('button', { name: '匯出 HTML' }).click();
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('alert')).toHaveText('翻譯失敗，請稍後再試。');
});

// FR-TRANS-04, TR-08, TR-31: the popup's Translate starts the run, the popup polls its
// progress, and Stop ends it with the shown paragraphs kept.
test('TestPopupRun_TranslateClicked_Progress_PolledAndStopped', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], gate: true });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml([0, 1, 2, 3, 4].map((index) => `段落${index}：${'あ'.repeat(495)}`)),
  });
  const popup = await openPopup(extensionContext, { target: page });
  const status = popup.getByText(/翻譯進度/);

  await popup.getByRole('button', { name: '翻譯此章節' }).click();
  await expect(status).toHaveText('翻譯進度 0/5');
  await waitForProviderCalls(extensionContext, 1);

  await releaseProviderGate(extensionContext);
  await expect(status).toHaveText('翻譯進度 3/5');

  await popup.getByRole('button', { name: '停止翻譯' }).click();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeVisible();
  await expect(status).toHaveText('翻譯進度 3/5');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(3);
});

// FR-STOR-03, FR-CACHE-03, FR-UI-02, FR-EXPORT-01, FR-EXPORT-03, TR-31, TR-47, TR-49:
// the popup storage section shows usage and ranges, confirms clear, and refreshes usage and session state.
test('TestPopupStorageSection_StoredTranslation_Cleared_RefreshesUsageAndState', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, { [translationKey]: storedTranslation });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  const storage = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '儲存空間' }) });

  await expect(translationSection.getByRole('button', { name: '匯出 HTML' })).toBeEnabled();
  await expect(translationSection.getByText('匯出內容僅供個人閱讀使用。')).toBeVisible();
  await expect(popup.getByRole('button', { name: '重新翻譯' })).toBeVisible();
  await expect(storage.getByRole('status')).toContainText('/');
  const usageBefore = await storage.getByRole('status').textContent();

  const range = storage.getByLabel('清除範圍');
  await expect(range.locator('option')).toHaveText([
    '1 小時以前',
    '3 小時以前',
    '12 小時以前',
    '1 天以前',
    '3 天以前',
    '7 天以前',
    '全部',
  ]);
  await expect(range).toHaveValue('6');

  await storage.getByRole('button', { name: '清除翻譯' }).click();
  const dialog = popup.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('確定清除所選範圍（全部）的翻譯？');
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).toBeHidden();
  expect((await readStorage(extensionContext))[translationKey]).toBeDefined();

  await storage.getByRole('button', { name: '清除翻譯' }).click();
  await popup.getByRole('dialog').getByRole('button', { name: '清除翻譯' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))[translationKey])
    .toBeUndefined();
  await expect(translationSection.getByRole('button', { name: '匯出 HTML' })).toBeDisabled();
  await expect(translationSection.getByRole('button', { name: '匯出 Markdown' })).toBeDisabled();
  await expect(translationSection.getByText('匯出內容僅供個人閱讀使用。')).toHaveCount(0);
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeVisible();
  await expect.poll(async () => storage.getByRole('status').textContent()).not.toBe(usageBefore);
});

// FR-UI-02, NFR-UI-01, TR-49: the popup storage row lets the range select fill the
// remaining width and places the clear control at the row end.
test('TestPopupStorageSection_Layout_Opened_SelectFillsRowAndClearEndAligned', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  const storage = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '儲存空間' }) });
  const row = storage.locator('.row');
  const select = row.getByLabel('清除範圍');
  const clear = row.getByRole('button', { name: '清除翻譯' });
  await expect(select).toBeVisible();
  await expect(clear).toBeVisible();
  const [rowBox, selectBox, clearBox] = await Promise.all([
    row.boundingBox(),
    select.boundingBox(),
    clear.boundingBox(),
  ]);
  if (rowBox === null || selectBox === null || clearBox === null) {
    throw new Error('missing storage row');
  }
  const gap = await row.evaluate((element) => parseFloat(getComputedStyle(element).columnGap));
  expect(Math.abs(selectBox.x - rowBox.x)).toBeLessThan(1);
  expect(Math.abs(selectBox.x + selectBox.width + gap - clearBox.x)).toBeLessThan(1);
  expect(Math.abs(clearBox.x + clearBox.width - (rowBox.x + rowBox.width))).toBeLessThan(1);
  expect(Math.abs(selectBox.width - (rowBox.width - gap - clearBox.width))).toBeLessThan(1);
});

// FR-KEY-05, TR-21: a provider chosen in the popup applies to the next run of the tab,
// and the stored default is unchanged.
test('TestPopupModel_ProviderChosen_Run_UsesItAndKeepsDefault', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, {
    'key:gemini': 'sk-gemini-0123456789',
    'keyHint:gemini': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: ['mock-model', 'second-model'],
  });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });

  const provider = popup.getByLabel('服務提供者');
  await expect(provider).toHaveValue('opencode-go');
  await provider.selectOption('gemini');
  await expect(provider).toHaveValue('gemini');
  const model = popup.getByLabel('模型');
  await model.selectOption('second-model');
  await expect(model).toHaveValue('second-model');

  await popup.getByRole('button', { name: '翻譯此章節' }).click();
  await expect(page.locator('.bunkodeck-translation').first()).toBeVisible();
  const posts = (await providerCalls(extensionContext)).filter((call) => call.method === 'POST');
  expect(posts.length).toBeGreaterThan(0);
  expect(posts.every((call) => call.url.includes('generativelanguage.googleapis.com'))).toBe(true);
  expect(posts.some((call) => call.url.includes('models/second-model'))).toBe(true);
  const { settings: stored } = (await readStorage(extensionContext)) as {
    settings: { activeModel: unknown };
  };
  expect(stored.activeModel).toEqual({ provider: 'opencode-go', model: 'mock-model' });
});
