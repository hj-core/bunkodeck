import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test, workerOf } from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  popupModelRequests,
  popupTabsQueryCalls,
  popupWorkerRequests,
  providerCalls,
  readStorage,
  releaseProviderGate,
  releaseTabMessages,
  resolvePopupModelRequest,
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
  version: 5,
  site: 'kakuyomu',
  workId: '1',
  episodeId: '2',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '譯題',
  paragraphs: [{ id: '2:body:0', text: 'これは測試訳です。' }],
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

/** Opens an arbitrary page from this HTML. */
async function openPage(context: BrowserContext, url: string, html: string): Promise<Page> {
  const page = await context.newPage();
  await page.route(url, (route) => route.fulfill({ body: html, contentType: 'text/html' }));
  await page.goto(url);
  return page;
}

/** Installs a gate on the popup's setSelection tab messages. */
async function gatePopupSelections(popup: Page): Promise<void> {
  await popup.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        tabs: { sendMessage(tabId: number, message: unknown): Promise<unknown> };
      };
    };
    const tabs = chrome.tabs;
    const original = tabs.sendMessage.bind(tabs);
    const requests: Array<{
      message: Record<string, unknown>;
      resolve: () => void;
      fail: () => void;
    }> = [];
    (
      globalThis as unknown as { __popupSelectionRequests?: () => Array<Record<string, unknown>> }
    ).__popupSelectionRequests = () => requests.map((entry) => entry.message);
    (
      globalThis as unknown as { __resolvePopupSelectionRequest?: (index: number) => void }
    ).__resolvePopupSelectionRequest = (index) => {
      const request = requests[index];
      if (request === undefined) {
        throw new Error(`popup selection request ${index} is not pending`);
      }
      request.resolve();
    };
    (
      globalThis as unknown as { __failPopupSelectionRequest?: (index: number) => void }
    ).__failPopupSelectionRequest = (index) => {
      const request = requests[index];
      if (request === undefined) {
        throw new Error(`popup selection request ${index} is not pending`);
      }
      request.fail();
    };
    tabs.sendMessage = async (tabId, message) => {
      if (
        typeof message === 'object' &&
        message !== null &&
        (message as { type?: unknown }).type === 'setSelection'
      ) {
        const record = message as Record<string, unknown>;
        return new Promise((resolve, reject) => {
          requests.push({
            message: record,
            resolve: () => {
              void original(tabId, record).then(resolve, reject);
            },
            fail: () => reject(new Error('selection failed')),
          });
        });
      }
      return original(tabId, message);
    };
  });
}

/** The setSelection tab messages the popup sent through the gate. */
async function popupSelectionRequests(popup: Page): Promise<Array<Record<string, unknown>>> {
  return popup.evaluate(() => {
    const read = (
      globalThis as unknown as {
        __popupSelectionRequests?: () => Array<Record<string, unknown>>;
      }
    ).__popupSelectionRequests;
    return read === undefined ? [] : read();
  });
}

/** Resolves one held popup setSelection request through the tab. */
async function resolvePopupSelectionRequest(popup: Page, index: number): Promise<void> {
  await popup.evaluate((at) => {
    const resolve = (
      globalThis as unknown as { __resolvePopupSelectionRequest?: (index: number) => void }
    ).__resolvePopupSelectionRequest;
    if (resolve === undefined) {
      throw new Error('popup selection gate is not installed');
    }
    resolve(at);
  }, index);
}

/** Rejects one held popup setSelection request. */
async function failPopupSelectionRequest(popup: Page, index: number): Promise<void> {
  await popup.evaluate((at) => {
    const fail = (
      globalThis as unknown as { __failPopupSelectionRequest?: (index: number) => void }
    ).__failPopupSelectionRequest;
    if (fail === undefined) {
      throw new Error('popup selection gate is not installed');
    }
    fail(at);
  }, index);
}

// TDD-001 §10: the popup stays busy while it reads the tab and becomes ready on release.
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
  await releaseTabMessages(popup);
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');
});

// FR-UI-01, FR-TRANS-04, UI-07, UI-08, UI-09, UI-43; C-08, C-17, C-34, C-39, C-50, C-63:
// the view switch is one labelled group, the progress is a status, and the catalog,
// storage and settings surfaces with their C-39 create control exist.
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
  await expect(popup.getByRole('heading', { name: '譯文規則' })).toBeVisible();
  await expect(popup.getByRole('button', { name: '建立譯文規則' })).toBeVisible();
  await expect(popup.getByRole('heading', { name: '儲存空間' })).toBeVisible();
  await expect(popup.getByRole('button', { name: '設定' })).toBeVisible();
});

// FR-EXPORT-01, FR-EXPORT-05, FR-EXPORT-10, FR-KEY-05, TR-63, UI-07, UI-08, UI-09, UI-18, UI-19, UI-21, UI-41, UI-42, UI-43, UI-54, UI-55;
// C-03, C-04, C-05, C-06, C-07, C-08, C-11, C-16, C-29, C-30, C-31, C-40, C-50, C-63: the
// popup's six sections expose their controls and labels in the stored-translation state.
test('TestPopup_StoredEpisode_Opened_ExposesControlsAndLabels', async ({ extensionContext }) => {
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
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });

  const viewGroup = popup.getByRole('group', { name: '顯示模式' });
  for (const name of ['雙語', '僅譯文', '僅原文']) {
    await expect(viewGroup.getByRole('button', { name })).toBeVisible();
  }
  await expect(popup.getByLabel('服務提供者')).toBeVisible();
  await expect(popup.getByLabel('模型')).toBeVisible();

  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('button', { name: '重新翻譯' })).toBeVisible();
  await expect(translationSection.getByRole('button', { name: '匯出 HTML' })).toBeVisible();
  await expect(translationSection.getByRole('button', { name: '匯出 Markdown' })).toBeVisible();
  await expect(translationSection.getByText('匯出內容僅供個人閱讀使用。')).toBeVisible();

  const catalogSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '譯文規則' }) });
  await expect(catalogSection.getByText('作品')).toBeVisible();
  await expect(catalogSection.getByRole('button', { name: '編輯' })).toBeVisible();

  const storage = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '儲存空間' }) });
  await expect(storage.getByRole('status')).toContainText('/');
  await expect(storage.getByRole('combobox', { name: '清除範圍' })).toBeVisible();
  await expect(storage.getByRole('button', { name: '清除翻譯' })).toBeVisible();
  await expect(popup.getByRole('button', { name: '設定' })).toBeVisible();
});

// FR-SITE-01, TR-31, UI-08; C-15: another page shows C-15.
test('TestPopup_UnsupportedPage_Opened_ShowsC15', async ({ extensionContext }) => {
  const page = await openPage(
    extensionContext,
    'https://example.com/',
    '<html><body><p>other</p></body></html>',
  );
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('status')).toHaveText('不支援此頁面。');
});

// FR-SITE-02, TR-31, UI-08, UI-14; C-12: a supported page whose content script does not answer shows C-12 as an alert.
test('TestPopup_SupportedPageWithoutAnswer_Opened_ShowsC12', async ({ extensionContext }) => {
  const page = await openPage(
    extensionContext,
    kakuyomuUrl,
    '<html><body><p>no episode body</p></body></html>',
  );
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('alert')).toHaveText('翻譯失敗，請稍後再試。');
});

// FR-SITE-01, TR-06, TR-31, UI-08; C-15: a matched work TOC page shows C-15, not C-12.
test('TestPopup_NarouWorkTOCPage_Opened_ShowsC15', async ({ extensionContext }) => {
  const page = await openPage(
    extensionContext,
    'https://ncode.syosetu.com/n1234ab/',
    '<html><body><h1 class="p-novel__title">作品名</h1></body></html>',
  );
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('status')).toHaveText('不支援此頁面。');
});

// FR-KEY-04, FR-KEY-11, TR-38, UI-19, UI-20, UI-55; C-01, C-27, C-62: with no key the popup
// shows C-27, keeps Translate disabled and opens no options page.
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
  await expect(translationSection.getByText('請先設定 API 金鑰。')).toHaveCount(0);
  const provider = popup.getByLabel('服務提供者');
  await expect(provider).toBeEnabled();
  await expect(provider.locator('option')).toHaveText(['未選擇']);
  await expect(popup.getByLabel('模型')).toBeDisabled();
  const translate = popup.getByRole('button', { name: '翻譯此章節' });
  await expect(translate).toBeDisabled();
  const pageCount = extensionContext.pages().length;
  await translate.dispatchEvent('click');
  expect(extensionContext.pages().length).toBe(pageCount);
  expect(await providerCalls(extensionContext)).toHaveLength(0);
});

// FR-KEY-15, TR-21, UI-19, UI-20, UI-55; C-01, C-29, C-30, C-62: choosing C-62 clears the tab's provider and model selection.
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

// FR-KEY-12, TR-65, UI-22; C-01, C-29, C-30: a keyed provider with a successful empty list
// stays selected, shows no error, enables a blank model select and disables translation.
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
  const blankOption = model.locator('option[value=""]');
  await expect(blankOption).toHaveAttribute('hidden', '');
  await expect(blankOption).toHaveAttribute('disabled', '');
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
    state: { selectedProvider: unknown; activeModel: unknown };
  };
  expect(state.state.selectedProvider).toBe('gemini');
  expect(state.state.activeModel).toBeNull();
});

// FR-KEY-02, FR-KEY-13, TR-44, TR-54, TR-64, TR-135, UI-14, UI-15, UI-41; C-29, C-30, C-43:
// a new provider selection whose list read hits a corrupt key keeps the attempted provider
// with no model, disables its model select and shows C-43 on the model section.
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
    'key:gemini 無法讀取（value: invalid_type），已略過。',
  );
  await expect(popup.getByLabel('模型')).toBeDisabled();
  await expect(popup.getByLabel('模型')).toHaveValue('');
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
});

// FR-KEY-05, FR-KEY-12, TR-65, UI-19, UI-20, UI-55, UI-57; C-01, C-29, C-30: a successful changed
// list omitting the active model clears the tab's active model, keeps the provider and
// leaves the stored default unchanged.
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

// FR-KEY-01, FR-KEY-05, FR-KEY-17, TR-21, TR-67, TR-132, UI-20; C-01, C-29, C-30, C-62:
// key hint changes update live presence, deletion clears an affected open tab selection,
// and a later key save does not re-seed it.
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

// FR-ERR-01, FR-KEY-13, TR-55, TR-64, UI-05, UI-14, UI-15, UI-41; C-13, C-29, C-30: an invalid key list
// failure shows C-13 in the popup and keeps the existing provider and active model while
// disabling translation.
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

// FR-TRANS-07, FR-TRANS-08, TR-31, TR-77, UI-19; C-01, C-02: the primary control shows Stop while a run is in flight and Translate once it stops.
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

// TR-77, UI-19; C-01, C-02, C-05, C-31: while a finished run still writes, the primary control is disabled and Stop is not shown.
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

// FR-CACHE-04, FR-EXPORT-01, FR-EXPORT-03, FR-EXPORT-10, TR-31, TR-128, TR-129, UI-08, UI-09, UI-19, UI-42, UI-54;
// C-06, C-07, C-16, C-31, C-39, C-40: with a stored translation the primary control is
// Refresh, the export controls and C-16 sit in the translation section, and a catalog
// shows its name with an edit button.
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

  const catalogSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '譯文規則' }) });
  await expect(catalogSection.getByText('作品')).toBeVisible();
  await expect(catalogSection.getByRole('button', { name: '編輯' })).toBeVisible();
  await expect(catalogSection.getByRole('button', { name: '建立譯文規則' })).toHaveCount(0);
});

// FR-ERR-01, FR-UI-01, TR-31, TR-90, UI-05, UI-08, UI-14; C-12: a failed popup action reports C-12 in an alert.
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

// FR-ERR-02, FR-UI-01, UI-08; C-28: the refusal summary is a status line.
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

// FR-STOR-01, TR-31, TR-44, TR-55, TR-136, UI-05, UI-08, UI-14; C-43: an unreadable stored record is reported in an alert.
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
  await expect(translationSection.getByRole('alert')).toHaveText(
    'translation:kakuyomu:1:2 無法讀取（version: invalid_value; site: invalid_value; workId: invalid_type; episodeId: invalid_type; translatedBy: invalid_type; episodeTitle: invalid_type; paragraphs: invalid_type; sourceFingerprint: invalid_type; updatedAtMs: invalid_type），已略過。',
  );
});

// FR-STOR-01, TR-31, TR-44, TR-55, TR-135, UI-08, UI-14; C-43: a corrupt settings record does not stop the episode tab.
test('TestPopup_CorruptSettings_Opened_ShowsStorageAlertAndEpisode', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { settings: { version: 99 } });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });

  await expect(popup.getByRole('alert')).toHaveText(
    'settings 無法讀取（version: invalid_value; view: invalid_value; activeModel: invalid_type; defaultStyle: invalid_type），已略過。',
  );
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeVisible();
});

// FR-EXPORT-01, FR-UI-01, TR-31, TR-90, TR-128, UI-08, UI-14; C-06, C-12: a failed export reports C-12 in an alert.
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

// FR-TRANS-04, FR-TRANS-07, FR-TRANS-08, TR-31, TR-77, TR-128, UI-08, UI-19;
// C-01, C-02, C-17: the popup's Translate starts the run, the popup polls its progress,
// and Stop ends it with the shown paragraphs kept.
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
  await expect(status).toHaveText('翻譯進度 0/6');
  await waitForProviderCalls(extensionContext, 1);

  await releaseProviderGate(extensionContext);
  await expect(status).toHaveText('翻譯進度 4/6');

  await popup.getByRole('button', { name: '停止翻譯' }).click();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeVisible();
  await expect(status).toHaveText('翻譯進度 4/6');
  await expect(page.locator('.bunkodeck-translation')).toHaveCount(4);
  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  await expect(translationSection.getByRole('alert')).toHaveCount(0);
});

// FR-STOR-03, FR-CACHE-03, FR-CACHE-05, FR-EXPORT-05, FR-EXPORT-10, TR-31,
// TR-47, TR-82, TR-123, UI-08, UI-19, UI-32, UI-33, UI-43, UI-68;
// C-06, C-07, C-11, C-16, C-19, C-31, C-46–C-49, C-64, C-66–C-68, C-74: the popup storage
// section shows usage and ranges, confirms clear, and refreshes usage and session state.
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

// FR-KEY-05, FR-KEY-06, FR-KEY-10, TR-21, UI-20, UI-21; C-01, C-29, C-30: a provider chosen
// in the popup applies to the next run of the tab, and the stored default is unchanged.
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
  await expect(model).toHaveValue('mock-model');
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

  const freshPage = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const freshPopup = await openPopup(extensionContext, { target: freshPage });
  await expect(freshPopup.getByLabel('服務提供者')).toHaveValue('opencode-go');
  await expect(freshPopup.getByLabel('模型')).toHaveValue('mock-model');
});

// FR-KEY-01, FR-KEY-05, FR-TRANS-01, TR-19, TR-21, TR-114, UI-20, UI-21; C-01, C-29, C-30:
// Vercel is selectable when keyed, auto-selects its first model, and translates through the Gateway.
test('TestPopupModel_VercelProviderChosen_Run_UsesVercel', async ({ extensionContext }) => {
  const vercelKey = 'sk-vercel-9876543210';
  const sourceParagraph = 'これはテストの段落です。';
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'vercel-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'key:vercel': vercelKey,
    'keyHint:vercel': { version: 1, present: true, last4: '3210' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: [{ id: 'vercel-model', type: 'language', modalities: { output: ['text'] } }],
  });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml([sourceParagraph]),
  });
  const popup = await openPopup(extensionContext, { target: page });
  const provider = popup.getByLabel('服務提供者');
  const model = popup.getByLabel('模型');
  await expect(provider).toHaveValue('opencode-go');
  await expect(provider.locator('option')).toHaveText([
    '未選擇',
    'opencode-go',
    'opencode-zen',
    'vercel',
  ]);

  await provider.selectOption('vercel');
  await expect(provider).toHaveValue('vercel');
  await expect(model).toHaveValue('vercel-model');

  await popup.getByRole('button', { name: '翻譯此章節' }).click();
  await expect(page.locator('.bunkodeck-translation').first()).toBeVisible();
  const posts = (await providerCalls(extensionContext)).filter((call) => call.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(posts[0]?.url).toBe('https://ai-gateway.vercel.sh/v4/ai/language-model');
  expect(posts[0]?.headers.authorization).toBe(`Bearer ${vercelKey}`);
  expect(posts[0]?.body).toContain(sourceParagraph);
  const stored = (await readStorage(extensionContext)).settings as {
    activeModel?: unknown;
  };
  expect(stored.activeModel).toEqual({ provider: 'opencode-go', model: 'vercel-model' });
});

// FR-TRANS-04, FR-TRANS-07, TR-31, TR-63, TR-128, UI-21, UI-56; C-01, C-17:
// the popup is ready and polls local progress while model list replies are pending,
// resolves tabs.query once, and repeats no provider or model request per poll tick.
test('TestPopup_SlowModelReply_Opened_ReadyPollingAndSingleTabResolve', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml(['段落0：短い文']),
  });
  const popup = await openPopup(extensionContext, {
    target: page,
    trackTabsQuery: true,
    gateWorkerModels: true,
  });
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(1);
  await expect(popup.getByLabel('模型')).toBeDisabled();

  await popup.getByRole('button', { name: '翻譯此章節' }).click();
  await expect(popup.getByText(/翻譯進度/)).toHaveText('翻譯進度 2/2');
  await popup.waitForTimeout(1100);
  expect(await popupTabsQueryCalls(popup)).toBe(1);
  const workerRequests = await popupWorkerRequests(popup);
  expect(workerRequests.filter((type) => type === 'listProviders')).toHaveLength(1);
  expect(workerRequests.filter((type) => type === 'listModels')).toHaveLength(1);
  expect(await popupModelRequests(popup)).toEqual(['opencode-go']);
  await resolvePopupModelRequest(popup, 0, ['mock-model']);
});

// FR-KEY-05, FR-KEY-12, TR-63, TR-65, UI-15, UI-20, UI-21, UI-56; C-29, C-30:
// late A and B model replies after A -> B -> A do not overwrite the current load.
test('TestPopup_ModelReplies_AChangedThenBack_StaleRepliesIgnored', async ({
  extensionContext,
}) => {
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
  const popup = await openPopup(extensionContext, { target: page, gateWorkerModels: true });
  const provider = popup.getByLabel('服務提供者');
  const model = popup.getByLabel('模型');
  await expect(provider.locator('option')).toHaveText([
    '未選擇',
    'opencode-go',
    'opencode-zen',
    'gemini',
  ]);
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(1);

  await provider.selectOption('gemini');
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(2);
  await provider.selectOption('opencode-go');
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(3);
  expect(await popupModelRequests(popup)).toEqual(['opencode-go', 'gemini', 'opencode-go']);

  await resolvePopupModelRequest(popup, 0, ['stale-a']);
  await expect.poll(async () => model.locator('option[value="stale-a"]').count()).toBe(0);
  await expect(model).toBeDisabled();

  await resolvePopupModelRequest(popup, 1, ['gemini-model']);
  await expect.poll(async () => model.locator('option[value="gemini-model"]').count()).toBe(0);
  await expect(model).toBeDisabled();

  await resolvePopupModelRequest(popup, 2, ['current-a']);
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('current-a');
  await expect(model.locator('option[value="current-a"]')).toHaveCount(1);
});

// FR-KEY-01, FR-KEY-05, FR-KEY-12, TR-63, TR-67, TR-118, UI-20, UI-21, UI-56; C-29, C-30:
// changing the selected provider's key last4 refetches its models.
test('TestPopup_KeyReplacedLast4_Observed_ModelsRefetched', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page, gateWorkerModels: true });
  const model = popup.getByLabel('模型');
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(1);
  await resolvePopupModelRequest(popup, 0, ['mock-model']);
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('mock-model');

  await popup.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { runtime: { sendMessage(message: unknown): Promise<unknown> } };
    };
    await chrome.runtime.sendMessage({
      type: 'saveKey',
      keyId: 'opencode',
      key: 'sk-test-9876543210',
    });
  });
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(2);
  expect(await popupModelRequests(popup)).toEqual(['opencode-go', 'opencode-go']);
  await resolvePopupModelRequest(popup, 1, ['mock-model', 'replaced-model']);
  await expect(model.locator('option[value="replaced-model"]')).toHaveCount(1);
});

// FR-KEY-05, FR-KEY-12, FR-KEY-13, UI-15, UI-21, UI-55; C-29, C-30:
// a failed provider selection retains the current provider, model and model list.
test('TestPopup_SelectionFailed_Chosen_RetainsProviderAndModelList', async ({
  extensionContext,
}) => {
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
  const popup = await openPopup(extensionContext, { target: page, gateWorkerModels: true });
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(1);
  await resolvePopupModelRequest(popup, 0, ['mock-model', 'second-model']);
  const provider = popup.getByLabel('服務提供者');
  const model = popup.getByLabel('模型');
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('mock-model');
  await gatePopupSelections(popup);
  await provider.selectOption('gemini');
  await expect.poll(async () => (await popupSelectionRequests(popup)).length).toBe(1);
  expect((await popupSelectionRequests(popup))[0]).toMatchObject({
    type: 'setSelection',
    selectedProvider: 'gemini',
    activeModel: null,
  });
  await failPopupSelectionRequest(popup, 0);
  await expect(provider).toHaveValue('opencode-go');
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('mock-model');
  await expect(model.locator('option[value="second-model"]')).toHaveCount(1);
  expect(await popupModelRequests(popup)).toEqual(['opencode-go']);
});

// FR-KEY-05, FR-KEY-12, TR-63, UI-15, UI-21, UI-56; C-29, C-30:
// a held selection ignores a late old-provider model reply.
test('TestPopup_SelectionHeldThenOldModelReply_Resolved_IgnoresOldReply', async ({
  extensionContext,
}) => {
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
  const popup = await openPopup(extensionContext, { target: page, gateWorkerModels: true });
  const provider = popup.getByLabel('服務提供者');
  const model = popup.getByLabel('模型');
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(1);
  await gatePopupSelections(popup);
  await provider.selectOption('gemini');
  await expect.poll(async () => (await popupSelectionRequests(popup)).length).toBe(1);
  expect((await popupSelectionRequests(popup))[0]).toMatchObject({
    type: 'setSelection',
    selectedProvider: 'gemini',
    activeModel: null,
  });
  await resolvePopupModelRequest(popup, 0, ['stale-model']);
  await popup.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  expect(await popupSelectionRequests(popup)).toHaveLength(1);
  await expect(model.locator('option[value="stale-model"]')).toHaveCount(0);
  await resolvePopupSelectionRequest(popup, 0);
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(2);
  expect(await popupModelRequests(popup)).toEqual(['opencode-go', 'gemini']);
  await resolvePopupModelRequest(popup, 1, ['gemini-model']);
  await expect.poll(async () => (await popupSelectionRequests(popup)).length).toBe(2);
  expect((await popupSelectionRequests(popup))[1]).toMatchObject({
    type: 'setSelection',
    selectedProvider: 'gemini',
    activeModel: { provider: 'gemini', model: 'gemini-model' },
  });
  await resolvePopupSelectionRequest(popup, 1);
  await expect(provider).toHaveValue('gemini');
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('gemini-model');
});

// FR-KEY-01, FR-KEY-07, TR-31, TR-63, TR-128, UI-14, UI-41; C-50, C-77:
// a provider-list failure leaves discovery unloaded, reports in the model section,
// and a later sync trigger retries discovery and loads the providers.
test('TestPopup_ProviderListFailed_LaterTrigger_RetriedAndLoaded', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, {
    target: page,
    gateWorkerModels: true,
    listProvidersFailures: 1,
  });
  const modelSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '模型' }) });
  await expect(modelSection.getByRole('alert')).toHaveText('無法存取儲存空間，請稍後再試。');
  await expect
    .poll(
      async () =>
        (await popupWorkerRequests(popup)).filter((type) => type === 'listProviders').length,
    )
    .toBe(1);

  await popup.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { runtime: { sendMessage(message: unknown): Promise<unknown> } };
    };
    await chrome.runtime.sendMessage({
      type: 'saveKey',
      keyId: 'opencode',
      key: 'sk-test-9876543210',
    });
  });
  await expect
    .poll(
      async () =>
        (await popupWorkerRequests(popup)).filter((type) => type === 'listProviders').length,
    )
    .toBe(2);
  await expect(modelSection.getByRole('alert')).toHaveCount(0);
  await expect(popup.getByLabel('服務提供者').locator('option')).toHaveText([
    '未選擇',
    'opencode-go',
    'opencode-zen',
  ]);
});

// TR-31, TR-128: teardown smoke check — closing the popup while a model reply is pending
// produces no page error; post-close state is unobservable in this E2E context.
test('TestPopup_ClosedWithPendingModelReply_Teardown_NoPageErrorSmoke', async ({
  extensionContext,
}) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page, gateWorkerModels: true });
  const errors: string[] = [];
  popup.on('pageerror', (error) => errors.push(error.message));
  await expect.poll(async () => (await popupModelRequests(popup)).length).toBe(1);
  await popup.close();
  await expect.poll(async () => errors).toEqual([]);
});

// UI-52, UI-53: the popup aligns the provider and model selects at the same inline start,
// fills the row with the primary and catalog controls, and splits the export row equally
// with the personal-use notice.
test('TestPopup_Layout_Opened_AlignsFieldsAndSplitsExportRow', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await seedStorage(extensionContext, { [translationKey]: storedTranslation });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');

  const provider = popup.getByLabel('服務提供者');
  const model = popup.getByLabel('模型');
  const providerBox = await provider.boundingBox();
  const modelBox = await model.boundingBox();
  if (providerBox === null || modelBox === null) {
    throw new Error('missing model selects');
  }
  expect(Math.abs(providerBox.x - modelBox.x)).toBeLessThan(1);

  const translationSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '翻譯' }) });
  const catalogSection = popup
    .locator('section')
    .filter({ has: popup.getByRole('heading', { name: '譯文規則' }) });
  const primary = translationSection.getByRole('button', { name: '重新翻譯' });
  const catalogAction = catalogSection.getByRole('button').first();
  const translationWidth = await translationSection.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  const catalogWidth = await catalogSection.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  const primaryBox = await primary.boundingBox();
  const catalogBox = await catalogAction.boundingBox();
  if (primaryBox === null || catalogBox === null) {
    throw new Error('missing full-width controls');
  }
  expect(Math.abs(primaryBox.width - translationWidth)).toBeLessThan(1);
  expect(Math.abs(catalogBox.width - catalogWidth)).toBeLessThan(1);

  const htmlExport = translationSection.getByRole('button', { name: '匯出 HTML' });
  const markdownExport = translationSection.getByRole('button', { name: '匯出 Markdown' });
  const htmlBox = await htmlExport.boundingBox();
  const markdownBox = await markdownExport.boundingBox();
  if (htmlBox === null || markdownBox === null) {
    throw new Error('missing export controls');
  }
  expect(Math.abs(htmlBox.y - markdownBox.y)).toBeLessThan(1);
  expect(Math.abs(htmlBox.width - markdownBox.width)).toBeLessThan(1);
  await expect(translationSection.getByText('匯出內容僅供個人閱讀使用。')).toBeVisible();
});

// UI-56: the popup loads its model list automatically and offers no manual refresh control.
test('TestPopup_ModelList_Opened_HasNoManualRefreshControl', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    fixture: kakuyomuFixture,
  });
  const popup = await openPopup(extensionContext, { target: page });
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(popup.getByLabel('模型')).toBeVisible();
  await expect(popup.getByRole('button', { name: '重新整理模型清單' })).toHaveCount(0);
});
