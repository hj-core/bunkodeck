import { readFileSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import {
  expect,
  failOptionsModelRequest,
  optionsCatalogRequests,
  optionsModelRequests,
  optionsPage,
  releaseOptionsCatalogRequest,
  releaseWorkerReplies,
  resolveOptionsModelRequest,
  test,
  workerOf,
} from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  providerCalls,
  readStorage,
  seedStorage,
  sendToTab,
  tabIdOf,
} from './harness';

const translationKey = 'translation:kakuyomu:101:7';
const checkpointKey = 'checkpoint:kakuyomu:101:7';

/** A valid catalog record, with any field replaced. */
function catalogRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 3,
    site: 'kakuyomu',
    workId: '101',
    name: '作品一',
    style: '風格一',
    terms: [['勇者', '勇士']],
    notes: null,
    updatedAtMs: 1,
    ...overrides,
  };
}

/** Synthetic term pairs for the catalog editor term-list scroll tests. */
function termPairs(count: number): Array<[string, string]> {
  return Array.from({ length: count }, (_, index) => [`語${index + 1}`, `訳${index + 1}`]);
}

/** The term list scroll area's content height, visible height and scroll offset. */
async function termListMetrics(dialog: Locator): Promise<{
  clientHeight: number;
  scrollHeight: number;
  scrollTop: number;
}> {
  return dialog.locator('table').evaluate((table) => {
    const scroll = table.parentElement;
    if (scroll === null) {
      throw new Error('missing term list scroll area');
    }
    return {
      clientHeight: scroll.clientHeight,
      scrollHeight: scroll.scrollHeight,
      scrollTop: scroll.scrollTop,
    };
  });
}

/** Whether a term input is fully inside the term list area and clear of its sticky header and footer. */
async function isTermInputVisibleInList(input: Locator): Promise<boolean> {
  return input.evaluate((element) => {
    const table = element.closest('table');
    const scroll = table?.parentElement ?? null;
    if (table === null || scroll === null) {
      return false;
    }
    const row = element.getBoundingClientRect();
    const area = scroll.getBoundingClientRect();
    const header = table.querySelector('thead')?.getBoundingClientRect();
    const footer = table.querySelector('tfoot')?.getBoundingClientRect();
    return (
      row.top >= area.top &&
      row.bottom <= area.bottom &&
      (header === undefined || row.top >= header.bottom) &&
      (footer === undefined || row.bottom <= footer.top)
    );
  });
}

/** The stored translation the storage section clears. */
const storedTranslation = {
  version: 5,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '7',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '譯題',
  paragraphs: [{ id: '7:body:0', text: 'これは測試訳です。' }],
  sourceFingerprint: null,
  updatedAtMs: 1,
};

/** Opens the options page, optionally at a catalog anchor. */
async function openOptions(context: BrowserContext, hash = ''): Promise<Page> {
  const url = new URL(workerOf(context).url());
  const page = await context.newPage();
  await page.goto(`${url.protocol}//${url.host}/options.html${hash}`);
  return page;
}

/** The storage section of the options page. */
function storageSection(page: Page) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: '儲存空間' }) });
}

/** One provider's key row on the options page. */
function keyRow(page: Page, id: 'opencode' | 'gemini' | 'vercel') {
  return page.locator('.key-row').filter({ has: page.getByText(id, { exact: true }) });
}

// FR-CAT-01, TR-49, UI-27, UI-32; C-19, C-20, C-71: deleting a catalog row opens the
// untitled confirm modal, cancel keeps the record and confirm deletes it.
test('TestCatalogSection_Delete_Clicked_ConfirmModal', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  const row = page.locator('tbody tr').filter({ hasText: '作品一' });
  const trigger = row.getByRole('button', { name: '刪除 作品一' });
  await trigger.click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog).toHaveAccessibleName('確定刪除譯文規則「作品一」？');
  await expect(confirmDialog.getByRole('heading')).toHaveCount(0);
  const confirm = confirmDialog.getByRole('button', { name: '刪除' });
  const cancel = confirmDialog.getByRole('button', { name: '取消' });
  await expect(confirm).toBeVisible();
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(confirmDialog).toBeHidden();
  expect((await readStorage(extensionContext))['catalog:kakuyomu:101']).toBeDefined();
  await trigger.click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['catalog:kakuyomu:101'])
    .toBeUndefined();
});

// FR-CAT-01, TR-49, UI-32; C-19, C-20, C-71: the confirmation modal focuses Cancel first,
// Escape cancels without deleting, and focus returns to the trigger.
test('TestConfirmDialog_Opened_EscapePressed_CancelsAndRestoresTriggerFocus', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  const row = page.locator('tbody tr').filter({ hasText: '作品一' });
  const trigger = row.getByRole('button', { name: '刪除 作品一' });
  await trigger.click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog).toHaveAccessibleName('確定刪除譯文規則「作品一」？');
  const confirm = confirmDialog.getByRole('button', { name: '刪除' });
  const cancel = confirmDialog.getByRole('button', { name: '取消' });
  await expect(cancel).toBeFocused();
  await expect(confirm).not.toBeFocused();

  await page.keyboard.press('Escape');
  await expect(confirmDialog).toBeHidden();
  expect((await readStorage(extensionContext))['catalog:kakuyomu:101']).toBeDefined();
  await expect(trigger).toBeFocused();
});

// FR-CACHE-03, FR-CACHE-05, TR-47, TR-82, UI-32; C-11, C-19, C-74:
// confirming clears after the modal closes and restores focus to the clear control.
test('TestConfirmDialog_Confirmed_ActionRuns_RestoresTriggerFocus', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { [translationKey]: storedTranslation });
  const page = await openOptions(extensionContext);
  const storage = storageSection(page);
  const clear = storage.getByRole('button', { name: '清除翻譯' });
  await clear.click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定清除所選範圍（全部）的翻譯？');
  await expect(confirmDialog.getByRole('button', { name: '取消' })).toBeFocused();

  await confirmDialog.getByRole('button', { name: '清除翻譯' }).click();
  await expect(confirmDialog).toBeHidden();
  await expect(clear).toBeFocused();
  await expect
    .poll(async () => (await readStorage(extensionContext))[translationKey])
    .toBeUndefined();
});

// FR-STOR-04, FR-STOR-07, TR-121, TR-49, UI-32, UI-67; C-20, C-45, C-59, C-72:
// mounted dialogs keep unique label and message IDs and each label resolves to its own text.
test('TestConfirmDialog_CoexistingDialogs_Opened_LabelIDsUnique', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ name: '' }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const editorDialog = page.locator('dialog[open]');
  await expect(editorDialog).toHaveCount(1);
  await editorDialog.getByRole('button', { name: '刪除', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(2);

  const report = await page.evaluate(() => {
    const dialogs = [...document.querySelectorAll('dialog')];
    const labelIds = dialogs.map((dialog) => dialog.getAttribute('aria-labelledby') ?? '');
    const allIds = [...document.querySelectorAll('[id]')].map((element) => element.id);
    const duplicates = [...new Set(allIds.filter((id, index) => allIds.indexOf(id) !== index))];
    const labels = labelIds.map((id) => document.getElementById(id)?.textContent ?? null);
    const editor = dialogs.find((dialog) => dialog.open && dialog.querySelector('h2') !== null);
    const describedBy = editor
      ?.querySelector('input[aria-describedby]')
      ?.getAttribute('aria-describedby');
    return {
      dialogCount: dialogs.length,
      labelIds,
      labels,
      duplicates,
      describedBy,
      message:
        describedBy === null || describedBy === undefined
          ? null
          : (document.getElementById(describedBy)?.textContent ?? null),
    };
  });
  expect(report.dialogCount).toBeGreaterThan(1);
  expect(report.labelIds.every((id) => id.length > 0)).toBe(true);
  expect(new Set(report.labelIds).size).toBe(report.dialogCount);
  expect(report.duplicates).toEqual([]);
  expect(report.labels.every((text) => text !== null && text.length > 0)).toBe(true);
  expect(report.describedBy).toBeTruthy();
  expect(report.message).toContain('已損毀');
});

// TDD-001 §10: the options page stays busy while it reads the worker and becomes ready on release.
test('TestOptionsPage_Loading_Opened_BusyThenReady', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext, { gateWorkerReplies: true });

  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');
  await releaseWorkerReplies(page);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false', {
    timeout: 15_000,
  });
});

// FR-UI-01, FR-STOR-03, TR-49, UI-13, UI-23, UI-31, UI-33, UI-44, UI-68;
// C-49, C-59, C-63, C-64, C-65, C-75: the options page shows the initial-view group,
// the empty catalog status, and the storage figures and range.
test('TestOptionsPage_EmptyState_Opened_ShowsGroupLabelAndStorageStatus', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext);

  await expect(page.getByRole('group', { name: '顯示模式' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '名稱' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '動作' })).toBeVisible();
  await expect(page.getByText('尚無譯文規則')).toHaveAttribute('role', 'status');
  // The catalog editor is closed until it is opened.
  await expect(page.locator('dialog[open]')).toBeHidden();
  const storage = storageSection(page);
  await expect(storage.getByRole('status')).toContainText('/');
  await expect(storage.getByRole('combobox', { name: '清除範圍' })).toBeVisible();
  await expect(storage.locator('select option:checked')).toHaveText('全部');
});

// FR-CAT-06, TR-134, UI-12; C-18, C-51, C-52: the default style is saved, and the reset restores the shipped style.
test('TestOptionsPage_DefaultStyle_SavedAndReset_StoredAndShipped', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext);
  const section = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '預設翻譯風格' }) });

  await section.getByLabel('預設翻譯風格').fill('自訂預設');
  await section.getByRole('button', { name: '儲存' }).click();
  await expect
    .poll(
      async () =>
        ((await readStorage(extensionContext)).settings as { defaultStyle?: string })?.defaultStyle,
    )
    .toBe('自訂預設');

  await section.getByRole('button', { name: '重設為預設' }).click();
  await expect
    .poll(
      async () =>
        ((await readStorage(extensionContext)).settings as { defaultStyle?: string })?.defaultStyle,
    )
    .toContain('請將日本網路小說的散文翻譯成**自然、道地的臺灣繁體中文**');
});

// FR-STOR-01, TR-44, TR-49, TR-90, UI-05, UI-31, UI-44, UI-46; C-34, C-65, C-77: a catalog list that cannot be read shows its failure and no empty list.
test('TestCatalogSection_ListReadFailed_Opened_ShowsFailure', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  await workerOf(extensionContext).evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        storage: { local: { get(keys: string[] | null): Promise<Record<string, unknown>> } };
      };
    };
    const local = chrome.storage.local;
    const original = local.get.bind(local);
    local.get = async (keys) => {
      if (Array.isArray(keys) && keys.some((key) => key.startsWith('catalog:'))) {
        throw new Error('storage failure');
      }
      return original(keys);
    };
  });

  const page = await openOptions(extensionContext);
  await expect(page.getByRole('alert')).toHaveText('無法存取譯文規則，請稍後再試。');
  await expect(page.getByText('尚無譯文規則')).toHaveCount(0);
});

// FR-CAT-01, FR-CAT-07, TR-49, UI-27, UI-44, UI-60; C-20, C-40, C-54, C-75:
// the action header names the action column with no hidden button text, and the row actions stay in that column.
test('TestCatalogSection_ActionHeader_Opened_NamesColumnWithoutHiddenButtons', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  const table = page.getByRole('table');
  const actionHeader = table.getByRole('columnheader', { name: '動作' });
  await expect(actionHeader).toBeVisible();
  await expect(actionHeader).toHaveText('動作');
  await expect(actionHeader.locator('button')).toHaveCount(0);
  const actionIndex = await actionHeader.evaluate(
    (element) => (element as HTMLTableCellElement).cellIndex,
  );
  expect(actionIndex).toBe(1);
  const actionCell = table.locator('tbody tr').first().locator('td').nth(actionIndex);
  await expect(actionCell.getByRole('button', { name: '編輯 作品一' })).toBeVisible();
  await expect(actionCell.getByRole('button', { name: '刪除 作品一' })).toBeVisible();
  await expect(actionCell.getByRole('button', { name: '匯出 作品一' })).toBeVisible();
  const actionCellIndex = await actionCell.evaluate(
    (element) => (element as HTMLTableCellElement).cellIndex,
  );
  expect(actionCellIndex).toBe(actionIndex);
});

// UI-02, UI-07, UI-18, UI-23, UI-25, UI-27, UI-33, UI-41, UI-60; C-43, C-59, C-75:
// long unbroken catalog names, work IDs and error text wrap without horizontal overflow on narrow surfaces.
test('TestLayout_LongUnbrokenText_NarrowViewport_NoHorizontalOverflow', async ({
  extensionContext,
}) => {
  const longName = 'x'.repeat(120);
  const popupName = 'y'.repeat(120);
  const longWorkId = '9'.repeat(80);
  const corruptWorkId = '8'.repeat(80);
  await seedStorage(extensionContext, {
    [`catalog:kakuyomu:${longWorkId}`]: catalogRecord({
      workId: longWorkId,
      name: longName,
    }),
    [`catalog:kakuyomu:${corruptWorkId}`]: catalogRecord({
      workId: corruptWorkId,
      name: '',
    }),
    'catalog:kakuyomu:1': catalogRecord({ workId: '1', name: popupName }),
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });

  const options = await openOptions(extensionContext);
  await options.setViewportSize({ width: 320, height: 640 });
  await expect(options.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(options.getByText(longName)).toBeVisible();
  const optionsOverflow = await options.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(optionsOverflow.scrollWidth).toBeLessThanOrEqual(optionsOverflow.clientWidth);

  const corrupt = await openOptions(extensionContext, `#catalog/kakuyomu/${corruptWorkId}`);
  await corrupt.setViewportSize({ width: 320, height: 640 });
  const dialog = corrupt.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText(`catalog:kakuyomu:${corruptWorkId}`);
  const corruptOverflow = await corrupt.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(corruptOverflow.scrollWidth).toBeLessThanOrEqual(corruptOverflow.clientWidth);

  const episode = await openEpisode(extensionContext, {
    url: 'https://kakuyomu.jp/works/1/episodes/2',
    html: kakuyomuEpisodeHtml(['一番目']),
  });
  const popup = await openPopup(extensionContext, { target: episode });
  await popup.setViewportSize({ width: 320, height: 640 });
  await expect(popup.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(popup.getByText(popupName)).toBeVisible();
  const popupOverflow = await popup.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(popupOverflow.scrollWidth).toBeLessThanOrEqual(popupOverflow.clientWidth);
});

// FR-CAT-08, TR-49, TR-81, UI-29, UI-30, UI-45, UI-63;
// C-18, C-20, C-24, C-32, C-37, C-38, C-53, C-60, C-61, C-69, C-75: an edited stored catalog opens with its work identity,
// its editor headings and C-18 save, and shows C-53 as the style placeholder.
test('TestCatalogEditor_StoredCatalog_Opened_ShowsWorkIdentityAndSaveLabel', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('kakuyomu / 101')).toBeVisible();
  const save = dialog.getByRole('button', { name: '儲存' });
  await expect(save).toBeVisible();
  await expect(dialog.getByRole('button', { name: '刪除', exact: true })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '詞彙表' })).toBeVisible();
  await expect(dialog.getByRole('columnheader', { name: '原文', exact: true })).toBeVisible();
  await expect(dialog.getByRole('columnheader', { name: '譯文', exact: true })).toBeVisible();
  const actionHeader = dialog.getByRole('columnheader', { name: '動作', exact: true });
  await expect(actionHeader).toBeVisible();
  await expect(actionHeader).toHaveAttribute('colspan', '3');
  await expect(dialog.getByRole('columnheader')).toHaveCount(3);
  await expect(dialog.getByLabel('原文 1')).toBeVisible();
  await expect(dialog.getByLabel('譯文 1')).toBeVisible();
  await expect(dialog.getByLabel('備註')).toBeVisible();
  const style = dialog.getByLabel('翻譯風格');
  await expect(style).toHaveAttribute('placeholder', '未設定時，將沿用預設翻譯風格。');
  await expect(dialog.getByText('未設定時，將沿用預設翻譯風格。')).toHaveCount(0);

  await style.fill('');
  await expect(style).toHaveAttribute('placeholder', '未設定時，將沿用預設翻譯風格。');
  await style.fill('風格二');
  await expect(dialog.getByText('未設定時，將沿用預設翻譯風格。')).toHaveCount(0);
});

// FR-CAT-01, TR-49, UI-45; C-19: Escape closes the catalog editor without
// saving, and focus returns to the edit trigger.
test('TestCatalogEditor_EditTriggerClicked_EscapePressed_ClosesAndRestoresFocus', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  const trigger = page.getByRole('button', { name: '編輯 作品一' });
  await trigger.click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('名稱').fill('未儲存');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect((await readStorage(extensionContext))['catalog:kakuyomu:101']).toMatchObject({
    name: '作品一',
  });
  await expect(trigger).toBeFocused();
});

// FR-CAT-08, FR-CAT-10, TR-49, TR-86, UI-30; C-20, C-58: an import that overwrites a
// stored catalog shows the C-58 replace control.
test('TestCatalogEditor_ImportOverwrite_Opened_ShowsReplaceLabel', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogRecord({ name: '匯入作品' }))),
  });
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: '取代' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '刪除', exact: true })).toBeVisible();
});

// FR-STOR-04, TR-121, TR-81, TR-84, UI-67; C-18, C-20, C-45, C-59: a structurally readable catalog
// opens for repair with C-45, its invalid field marked and its save disabled until it validates.
test('TestCatalogEditor_CorruptStoredCatalog_Opened_ShowsRepairMessage', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ name: '' }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveText(
    'catalog:kakuyomu:101 已損毀（name: blank），請修正標示的內容後儲存。',
  );
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'true');
  const save = dialog.getByRole('button', { name: '儲存' });
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole('button', { name: '刪除', exact: true })).toBeVisible();

  await dialog.getByLabel('名稱').fill('作品二');
  await expect(save).toBeEnabled();
});

// FR-STOR-04, FR-CAT-12, FR-CAT-14, TR-121, UI-30, UI-67; C-18, C-24, C-32, C-53: leaving empty optional fields clears their marks without typing.
test('TestCatalogEditor_RepairBlankOptionalFields_Blurred_SaveEnabled', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ style: '', notes: '' }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const save = dialog.getByRole('button', { name: '儲存' });
  await expect(save).toBeDisabled();
  const style = dialog.getByLabel('翻譯風格');
  await expect(style).toHaveAttribute('aria-invalid', 'true');
  await expect(style).toHaveAttribute('placeholder', '未設定時，將沿用預設翻譯風格。');
  await expect(dialog.getByLabel('備註')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByText('未設定時，將沿用預設翻譯風格。')).toHaveCount(0);

  await dialog.getByLabel('翻譯風格').focus();
  await dialog.getByLabel('翻譯風格').blur();
  await expect(dialog.getByLabel('翻譯風格')).toHaveAttribute('aria-invalid', 'false');
  await expect(save).toBeDisabled();

  await dialog.getByLabel('備註').focus();
  await dialog.getByLabel('備註').blur();
  await expect(dialog.getByLabel('備註')).toHaveAttribute('aria-invalid', 'false');
  await expect(save).toBeEnabled();

  await save.click();
  await expect(dialog).toBeHidden();
  const stored = await readStorage(extensionContext);
  expect(stored['catalog:kakuyomu:101']).toMatchObject({ style: null, notes: null });
});

// FR-STOR-04, FR-CAT-14, TR-121, UI-30, UI-45; C-18, C-24, C-32, C-53: a blank note does not show C-53 while the style is set.
test('TestCatalogEditor_NonBlankStyleBlankNote_Opened_HidesInheritHint', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ style: '風格一', notes: '' }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('未設定時，將沿用預設翻譯風格。')).toHaveCount(0);
  await expect(dialog.getByLabel('翻譯風格')).toHaveAttribute(
    'placeholder',
    '未設定時，將沿用預設翻譯風格。',
  );
  const save = dialog.getByRole('button', { name: '儲存' });
  await expect(save).toBeDisabled();

  await dialog.getByLabel('備註').focus();
  await dialog.getByLabel('備註').blur();
  await expect(dialog.getByLabel('備註')).toHaveAttribute('aria-invalid', 'false');
  await expect(dialog.getByText('未設定時，將沿用預設翻譯風格。')).toHaveCount(0);
  await expect(save).toBeEnabled();
});

// FR-STOR-04, TR-121, TR-81, TR-84, UI-67; C-45, C-59: a catalog whose only corrupt field is unmarked
// metadata still shows C-45 with a detail, not empty parentheses.
test('TestCatalogEditor_MetadataOnlyCorrupt_Opened_ShowsDetailWithoutMark', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ updatedAtMs: -1 }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveText(
    'catalog:kakuyomu:101 已損毀（updatedAtMs: too_small），請修正標示的內容後儲存。',
  );
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'false');
});

// FR-STOR-05, FR-STOR-06, FR-STOR-07, TR-121, TR-52, TR-81, UI-62, UI-67;
// C-19, C-20, C-43, C-54, C-72: an untrustworthy catalog is discard-only, the
// rescue export writes it unchanged, and the delete needs its confirmation.
test('TestCatalogEditor_UntrustworthyCatalog_Opened_DiscardOnly', async ({ extensionContext }) => {
  const record = catalogRecord({ workId: '999' });
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': record });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveText(
    'catalog:kakuyomu:101 無法讀取（workId: invalid_literal），已略過。',
  );

  const started = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '匯出' }).click();
  const download = await started;
  expect(download.suggestedFilename()).toBe('catalog-kakuyomu-101-raw.json');
  expect(JSON.parse(readFileSync(await download.path(), 'utf8'))).toEqual(record);

  await dialog.getByRole('button', { name: '刪除' }).click();
  const confirmDialog = page.getByRole('dialog').filter({ hasText: '確定刪除這筆譯文規則？' });
  await expect(confirmDialog).toBeVisible();
  const confirm = confirmDialog.getByRole('button', { name: '刪除' });
  const cancel = confirmDialog.getByRole('button', { name: '取消' });
  await expect(cancel).toBeVisible();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await readStorage(extensionContext))['catalog:kakuyomu:101'])
    .toBeUndefined();
});

// FR-CAT-10, FR-CAT-16, TR-51, TR-81, TR-86, UI-45, UI-67; C-18, C-57, C-59, C-60, C-61: a damaged catalog file opens
// as a draft, marks its invalid fields, shows C-57 and enables the save once it validates.
test('TestCatalogEditor_ImportedDamagedFile_Opened_MarksFieldsAndDisablesSave', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        version: 3,
        site: 'kakuyomu',
        workId: '102',
        name: '',
        style: null,
        terms: [['', '']],
        notes: null,
        updatedAtMs: 1,
      }),
    ),
  });
  const dialog = page.locator('dialog[open]');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveText(
    '譯文規則已損毀（name: blank; terms.0.0: blank; terms.0.1: blank），請修正標示的內容後儲存。',
  );
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('原文 1')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('譯文 1')).toHaveAttribute('aria-invalid', 'true');
  const save = dialog.getByRole('button', { name: '儲存' });
  await expect(save).toBeDisabled();

  await dialog.getByLabel('名稱').fill('作品');
  await dialog.getByLabel('原文 1').fill('勇者');
  await dialog.getByLabel('譯文 1').fill('勇士');
  await expect(save).toBeEnabled();
});

// FR-CAT-16, FR-STOR-04, TR-121, TR-51, TR-81, TR-86, UI-45, UI-67; C-20, C-57: a removed term
// shifts its marks, and the other marks and the message stay.
test('TestCatalogEditor_TermRemoved_Kept_OtherMarksAndRemappedTerms', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify(
        catalogRecord({
          workId: '104',
          name: '',
          terms: [
            ['勇者', '勇士'],
            ['魔王', 7],
          ],
        }),
      ),
    ),
  });
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('譯文規則已損毀');
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('譯文 2')).toHaveAttribute('aria-invalid', 'true');

  await dialog.getByRole('button', { name: '刪除 1' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('譯文 1')).toHaveAttribute('aria-invalid', 'true');
});

// FR-CAT-10, TR-51, TR-81, TR-86; C-18: a catalog file time of 0 survives a save.
test('TestCatalogEditor_EpochZeroTime_Saved_KeptZero', async ({ extensionContext }) => {
  const page = await openOptions(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogRecord({ workId: '105', updatedAtMs: 0 }))),
  });
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(dialog).toBeHidden();
  const stored = (await readStorage(extensionContext))['catalog:kakuyomu:105'] as
    | { updatedAtMs?: number }
    | undefined;
  expect(stored?.updatedAtMs).toBe(0);
});

// FR-CACHE-03, FR-CACHE-05, TR-47, TR-49, TR-82, UI-13, UI-32;
// C-11, C-19, C-49, C-74: the clear confirms first, the cancel clears nothing, and the
// confirmation removes the stored translation.
test('TestStorageSection_StoredTranslation_Confirmed_ClearedOrCancelled', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    [translationKey]: storedTranslation,
    [checkpointKey]: storedTranslation,
  });
  const page = await openOptions(extensionContext);
  const storage = storageSection(page);

  const clear = storage.getByRole('button', { name: '清除翻譯' });
  await clear.click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定清除所選範圍（全部）的翻譯？');
  const confirm = confirmDialog.getByRole('button', { name: '清除翻譯' });
  const cancel = confirmDialog.getByRole('button', { name: '取消' });
  await expect(confirm).toBeVisible();
  await cancel.click();
  await expect(confirmDialog).toBeHidden();
  expect((await readStorage(extensionContext))[translationKey]).toBeDefined();
  expect((await readStorage(extensionContext))[checkpointKey]).toBeDefined();

  await clear.click();
  await page.getByRole('dialog').getByRole('button', { name: '清除翻譯' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))[translationKey])
    .toBeUndefined();
  expect((await readStorage(extensionContext))[checkpointKey]).toBeUndefined();
});

// FR-CACHE-03, TR-47, TR-136: an explicit clear removes corrupt episode records.
test('TestStorageSection_CorruptRecords_Confirmed_Cleared', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    [translationKey]: { version: 2 },
    [checkpointKey]: { version: 2 },
  });
  const page = await openOptions(extensionContext);
  const storage = storageSection(page);

  await storage.getByRole('button', { name: '清除翻譯' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '清除翻譯' }).click();
  await expect
    .poll(async () => {
      const stored = await readStorage(extensionContext);
      return [stored[translationKey], stored[checkpointKey]];
    })
    .toEqual([undefined, undefined]);
});

// FR-STOR-01, TR-44, TR-49, TR-82, TR-90, UI-13; C-11, C-50, C-77: a rejected clear shows its storage message and keeps the record.
test('TestStorageSection_ClearRejected_Confirmed_ShowsStorageAlert', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { [translationKey]: storedTranslation });
  await failStorage(extensionContext, 'remove');
  const page = await openOptions(extensionContext);
  const storage = storageSection(page);

  await storage.getByRole('button', { name: '清除翻譯' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '清除翻譯' }).click();
  await expect(storage.getByRole('alert')).toHaveText('無法存取儲存空間，請稍後再試。');
  expect((await readStorage(extensionContext))[translationKey]).toBeDefined();
});

/** Replaces one storage method in the worker. */
async function failStorage(context: BrowserContext, method: 'set' | 'remove'): Promise<void> {
  await workerOf(context).evaluate(async (operation) => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        storage: {
          local: {
            set(items: Record<string, unknown>): Promise<void>;
            remove(keys: string[]): Promise<void>;
          };
        };
      };
    };
    const local = chrome.storage.local;
    if (operation === 'set') {
      const original = local.set.bind(local);
      local.set = async (items) => {
        if (Object.keys(items).includes('settings')) {
          throw new Error('storage unavailable');
        }
        return original(items);
      };
    } else {
      local.remove = async () => {
        throw new Error('storage unavailable');
      };
    }
  }, method);
}

// FR-STOR-01, TR-49, TR-84, TR-90, UI-46; C-04, C-08, C-77: a rejected settings write shows the page alert.
test('TestOptionsPage_SettingsWriteRejected_Saved_ShowsPageAlert', async ({ extensionContext }) => {
  await failStorage(extensionContext, 'set');
  const page = await openOptions(extensionContext);

  await page.getByRole('button', { name: '僅譯文' }).click();
  await expect(page.getByRole('alert')).toHaveText('無法存取設定，請稍後再試。');
});

// FR-KEY-13, TR-49, TR-64, UI-05, UI-11, UI-46, UI-24; C-42, C-77, C-78: a failed model list shows the provider key-row alert.
test('TestOptionsPage_ModelListFailed_Opened_ShowsKeyRowAlert', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  await workerOf(extensionContext).evaluate(() => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/v1/models')) {
        throw new Error('model list failed');
      }
      return original(input, init);
    };
  });

  const page = await openOptions(extensionContext);
  const opencodeRow = keyRow(page, 'opencode');
  const modelSection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '預設模型' }) });
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(modelSection.getByRole('alert')).toHaveCount(0);
});

// FR-ERR-01, FR-KEY-13, TR-49, TR-64, UI-05, UI-11, UI-46; C-13, C-42: an invalid key list failure shows C-13 and keeps the selection.
test('TestOptionsPage_ModelListInvalidKey_Opened_ShowsC13', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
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

  const page = await openOptions(extensionContext);
  await expect(page.getByRole('alert')).toHaveText('API 金鑰無效。');
  await expect(page.getByLabel('預設模型')).toHaveValue('opencode-go/mock-model');
});

// FR-STOR-01, TR-24, TR-49, TR-55, TR-135, UI-05, UI-11, UI-46;
// C-09, C-18, C-40, C-43, C-76: an unreadable key record shows its C-43 alert in the key row,
// and a successful save clears the message.
test('TestOptionsPage_CorruptKeyHint_Opened_ShowsKeyAlert', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'key:opencode': 42,
    'keyHint:opencode': 42,
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openOptions(extensionContext);

  const keySection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'API 金鑰' }) });
  const opencodeRow = keyRow(page, 'opencode');
  await expect(opencodeRow.getByRole('alert')).toHaveText(
    'key:opencode 無法讀取（value: invalid_type），已略過。',
  );
  await expect(opencodeRow).not.toContainText('未設定');

  // A successful save clears the earlier message.
  await opencodeRow.getByRole('button', { name: '編輯 opencode' }).click();
  await page.getByLabel('API 金鑰 opencode').fill('sk-test-0123456789');
  await keySection.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

// FR-KEY-01, FR-KEY-02, FR-KEY-08, TR-80, UI-26, UI-32, UI-36, UI-70;
// C-09, C-18, C-19, C-20, C-40, C-73: a key edit focuses the empty masked field and cancels
// without writing, and a key delete confirms first.
test('TestOptionsPage_KeyActions_Clicked_ConfirmedAndFocused', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  const page = await openOptions(extensionContext);
  await expect(page.getByText('••••••••6789')).toBeVisible();
  await expect(page.getByRole('button', { name: '編輯 opencode' })).toBeVisible();
  await expect(page.getByRole('button', { name: '刪除 opencode' })).toBeEnabled();

  await page.getByRole('button', { name: '編輯 opencode' }).click();
  const keyInput = page.getByLabel('API 金鑰 opencode');
  await expect(keyInput).toBeFocused();
  await expect(keyInput).toHaveValue('');
  // The password field is guarded against the password manager and spell check.
  await expect(keyInput).toHaveAttribute('autocomplete', 'off');
  await expect(keyInput).toHaveAttribute('spellcheck', 'false');

  await page.getByRole('button', { name: '取消' }).click();
  await expect(keyInput).toHaveCount(0);
  await expect(page.getByText('••••••••6789')).toBeVisible();
  expect((await readStorage(extensionContext))['key:opencode']).toBe('sk-test-0123456789');

  await page.getByRole('button', { name: '刪除 opencode' }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定刪除 opencode 的 API 金鑰？');
  await confirmDialog.getByRole('button', { name: '取消' }).click();
  await expect(confirmDialog).toBeHidden();
  expect((await readStorage(extensionContext))['key:opencode']).toBeDefined();

  await page.getByRole('button', { name: '刪除 opencode' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['key:opencode'])
    .toBeUndefined();
});

// FR-KEY-01, FR-KEY-02, FR-KEY-08, TR-68, TR-80, UI-11, UI-25, UI-26, UI-36, UI-59, UI-70;
// C-18, C-19, C-20, C-40, C-76: the three key rows show order, C-76, disabled delete when unset,
// single-row editing, outside-click retention and save validation.
test('TestOptionsPage_KeyRows_Opened_ShowOrderUnsetDisabledAndEditRules', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openOptions(extensionContext);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  const opencodeRow = keyRow(page, 'opencode');
  const geminiRow = keyRow(page, 'gemini');
  const vercelRow = keyRow(page, 'vercel');
  expect(await page.locator('.key-row > span').allTextContents()).toEqual([
    'opencode',
    'gemini',
    'vercel',
  ]);
  await expect(opencodeRow.getByText('opencode', { exact: true })).toBeVisible();
  await expect(geminiRow.getByText('gemini', { exact: true })).toBeVisible();
  await expect(vercelRow.getByText('vercel', { exact: true })).toBeVisible();
  await expect(opencodeRow).toContainText('••••••••6789');
  await expect(geminiRow).toContainText('未設定');
  await expect(vercelRow).toContainText('未設定');
  await expect(geminiRow.getByRole('button', { name: '刪除 gemini' })).toBeDisabled();
  await expect(vercelRow.getByRole('button', { name: '刪除 vercel' })).toBeDisabled();

  await opencodeRow.getByRole('button', { name: '編輯 opencode' }).click();
  const input = page.getByLabel('API 金鑰 opencode');
  await expect(input).toHaveValue('');
  await expect(opencodeRow.getByRole('button', { name: '儲存' })).toBeDisabled();
  await expect(opencodeRow.getByRole('button', { name: '取消' })).toBeVisible();
  await expect(geminiRow.getByRole('button', { name: '編輯 gemini' })).toBeDisabled();
  await expect(geminiRow.getByRole('button', { name: '刪除 gemini' })).toBeDisabled();
  await expect(vercelRow.getByRole('button', { name: '編輯 vercel' })).toBeDisabled();
  await expect(vercelRow.getByRole('button', { name: '刪除 vercel' })).toBeDisabled();

  await input.fill('abc');
  await expect(opencodeRow.getByRole('button', { name: '儲存' })).toBeDisabled();
  await input.fill('sk-new-0123456789');
  await expect(opencodeRow.getByRole('button', { name: '儲存' })).toBeEnabled();

  // Clicking outside keeps the edit row and its draft.
  await page.getByRole('heading', { name: '預設模型' }).click();
  await expect(input).toHaveValue('sk-new-0123456789');
  await expect(opencodeRow.getByRole('button', { name: '儲存' })).toBeEnabled();

  await opencodeRow.getByRole('button', { name: '取消' }).click();
  await expect(page.getByLabel('API 金鑰 opencode')).toHaveCount(0);
  await expect(opencodeRow).toContainText('••••••••6789');
  expect((await readStorage(extensionContext))['key:opencode']).toBe('sk-test-0123456789');
});

// FR-KEY-08, FR-STOR-01, TR-44, TR-84, TR-90, UI-05, UI-46;
// C-09, C-19, C-20, C-73, C-77: a failed key delete is reported in the API key row, not the page.
test('TestOptionsPage_KeyDeleteFailed_Confirmed_ShowsKeyAlert', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  const page = await openOptions(extensionContext);
  await expect(page.getByText('••••••••6789')).toBeVisible();
  await page.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        runtime: { sendMessage(message: unknown): Promise<unknown> };
      };
    };
    const runtime = chrome.runtime;
    const original = runtime.sendMessage.bind(runtime);
    runtime.sendMessage = async (message) => {
      if ((message as { type?: string }).type === 'deleteKey') {
        return {
          type: 'failure',
          failure: {
            concept: 'key',
            subject: { keyId: 'opencode' },
            cause: {
              source: 'storage',
              code: 'unavailable',
              recordKey: 'key:opencode',
              detail: null,
            },
          },
        };
      }
      return original(message);
    };
  });
  await page.getByRole('button', { name: '刪除 opencode' }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定刪除 opencode 的 API 金鑰？');
  await confirmDialog.getByRole('button', { name: '刪除' }).click();
  const opencodeRow = keyRow(page, 'opencode');
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取 API 金鑰，請稍後再試。');
  await expect(page.getByRole('alert')).toHaveCount(1);
  expect((await readStorage(extensionContext))['key:opencode']).toBe('sk-test-0123456789');
});

// FR-KEY-01, FR-KEY-03, FR-STOR-01, TR-49, TR-54, TR-90, UI-11, UI-46, UI-26;
// C-09, C-18, C-40, C-77: a rejected save is reported on the API key row, not the page.
test('TestOptionsPage_KeySaveRejected_Saved_ShowsKeyAlert', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
  });
  const page = await openOptions(extensionContext);
  const keySection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'API 金鑰' }) });
  await page.getByRole('button', { name: '編輯 opencode' }).click();
  await page.getByLabel('API 金鑰 opencode').fill('sk-test-0123456789');
  await page.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        runtime: { sendMessage(message: unknown): Promise<unknown> };
      };
    };
    const runtime = chrome.runtime;
    const original = runtime.sendMessage.bind(runtime);
    runtime.sendMessage = async (message) => {
      if ((message as { type?: string }).type === 'saveKey') {
        throw new Error('worker bridge failed');
      }
      return original(message);
    };
  });
  await keySection.getByRole('button', { name: '儲存' }).click();
  const opencodeRow = page
    .locator('.key-row')
    .filter({ has: page.getByText('opencode', { exact: true }) });
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取 API 金鑰，請稍後再試。');
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.locator('main > p[role="alert"]')).toHaveCount(0);
  expect((await readStorage(extensionContext))['key:opencode']).toBeUndefined();
});

// FR-KEY-08, FR-STOR-01, TR-49, TR-54, TR-90, UI-05, UI-46, UI-26;
// C-09, C-20, C-73, C-77: a rejected delete is reported on the API key row, not the page.
test('TestOptionsPage_KeyDeleteRejected_Confirmed_ShowsKeyAlert', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  const page = await openOptions(extensionContext);
  await expect(page.getByText('••••••••6789')).toBeVisible();
  await page.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        runtime: { sendMessage(message: unknown): Promise<unknown> };
      };
    };
    const runtime = chrome.runtime;
    const original = runtime.sendMessage.bind(runtime);
    runtime.sendMessage = async (message) => {
      if ((message as { type?: string }).type === 'deleteKey') {
        throw new Error('worker bridge failed');
      }
      return original(message);
    };
  });
  await page.getByRole('button', { name: '刪除 opencode' }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定刪除 opencode 的 API 金鑰？');
  await confirmDialog.getByRole('button', { name: '刪除' }).click();
  const opencodeRow = page
    .locator('.key-row')
    .filter({ has: page.getByText('opencode', { exact: true }) });
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取 API 金鑰，請稍後再試。');
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.locator('main > p[role="alert"]')).toHaveCount(0);
  expect((await readStorage(extensionContext))['key:opencode']).toBe('sk-test-0123456789');
});

// FR-STOR-01, TR-49, TR-54, TR-90, UI-05, UI-46, UI-26;
// C-08, C-09, C-18, C-40, C-77: a key-action rejection leaves an existing page alert in place.
test('TestOptionsPage_KeySaveRejectedWithPageAlert_Saved_KeepsPageAlert', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
  });
  await failStorage(extensionContext, 'set');
  const page = await openOptions(extensionContext);
  await page.getByRole('button', { name: '僅譯文' }).click();
  const pageAlert = page.locator('main > p[role="alert"]');
  await expect(pageAlert).toHaveText('無法存取設定，請稍後再試。');
  await page.getByRole('button', { name: '編輯 opencode' }).click();
  await page.getByLabel('API 金鑰 opencode').fill('sk-test-0123456789');
  await page.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        runtime: { sendMessage(message: unknown): Promise<unknown> };
      };
    };
    const runtime = chrome.runtime;
    const original = runtime.sendMessage.bind(runtime);
    runtime.sendMessage = async (message) => {
      if ((message as { type?: string }).type === 'saveKey') {
        throw new Error('worker bridge failed');
      }
      return original(message);
    };
  });
  const keySection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'API 金鑰' }) });
  await keySection.getByRole('button', { name: '儲存' }).click();
  const opencodeRow = page
    .locator('.key-row')
    .filter({ has: page.getByText('opencode', { exact: true }) });
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取 API 金鑰，請稍後再試。');
  await expect(pageAlert).toHaveText('無法存取設定，請稍後再試。');
  await expect(page.getByRole('alert')).toHaveCount(2);
  expect((await readStorage(extensionContext))['key:opencode']).toBeUndefined();
});

// FR-KEY-08, TR-90, UI-05, UI-46; C-08, C-09, C-20, C-73, C-77:
// an unexpected follow-up settings write rejection reports on the page, not the key row.
test('TestOptionsPage_KeyDeleteFollowUpWriteRejected_Confirmed_ShowsPageAlert', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openOptions(extensionContext);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        runtime: { sendMessage(message: unknown): Promise<unknown> };
      };
    };
    const runtime = chrome.runtime;
    const original = runtime.sendMessage.bind(runtime);
    runtime.sendMessage = async (message) => {
      if ((message as { type?: string }).type === 'saveSettings') {
        throw new Error('settings bridge failed');
      }
      return original(message);
    };
  });
  await page.getByRole('button', { name: '刪除 opencode' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  const pageAlert = page.locator('main > p[role="alert"]');
  await expect(pageAlert).toHaveText('無法存取設定，請稍後再試。');
  const opencodeRow = keyRow(page, 'opencode');
  await expect(opencodeRow.getByRole('alert')).toHaveCount(0);
  expect((await readStorage(extensionContext))['key:opencode']).toBeUndefined();
});

// FR-KEY-01, FR-KEY-02, FR-KEY-03, TR-68, TR-80, UI-26, UI-36, UI-70; C-18, C-19, C-40:
// key edit focuses the input, Enter saves a valid draft, Escape cancels and restores focus to Edit.
test('TestOptionsPage_KeyEdit_Keyboard_SavesAndCancelsWithFocus', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  const page = await openOptions(extensionContext);
  const edit = page.getByRole('button', { name: '編輯 opencode' });
  await edit.click();
  const input = page.getByLabel('API 金鑰 opencode');
  await expect(input).toBeFocused();
  await input.fill('abc');
  await input.press('Enter');
  await expect(input).toBeVisible();
  expect((await readStorage(extensionContext))['key:opencode']).toBe('sk-test-0123456789');
  await input.fill('sk-new-0123456789');
  await input.press('Enter');
  await expect
    .poll(async () => (await readStorage(extensionContext))['key:opencode'])
    .toBe('sk-new-0123456789');
  await expect(input).toHaveCount(0);
  await expect(edit).toBeFocused();
  await edit.click();
  const escapeInput = page.getByLabel('API 金鑰 opencode');
  await expect(escapeInput).toBeFocused();
  await escapeInput.press('Escape');
  await expect(escapeInput).toHaveCount(0);
  await expect(edit).toBeFocused();
  await edit.click();
  const cancelInput = page.getByLabel('API 金鑰 opencode');
  await expect(cancelInput).toBeFocused();
  await page.getByRole('button', { name: '取消' }).click();
  await expect(cancelInput).toHaveCount(0);
  await expect(edit).toBeFocused();
});

// FR-KEY-01, FR-KEY-06, FR-KEY-07, FR-KEY-13, FR-KEY-16, TR-64, TR-119, UI-11, UI-25, UI-46, UI-47;
// C-13, C-77, C-78, C-79: the shared opencode row shows the priority alert and retains each provider's error.
test('TestOptionsPage_SharedKeyListErrors_Opened_ShowsPriorityAndRetains', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  const page = await optionsPage(extensionContext, { gateWorkerModels: true });
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(2);
  expect(await optionsModelRequests(page)).toEqual(['opencode-go', 'opencode-zen']);
  const opencodeRow = page
    .locator('.key-row')
    .filter({ has: page.getByText('opencode', { exact: true }) });
  await failOptionsModelRequest(page, 0);
  await failOptionsModelRequest(page, 1, {
    concept: 'model-list',
    subject: { provider: 'opencode-zen' },
    cause: { source: 'provider', code: 'invalid-key' },
  });
  await expect(opencodeRow.getByRole('alert')).toHaveText('API 金鑰無效。');
  const refresh = page.getByRole('button', { name: '重新整理模型清單' });
  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(4);
  await failOptionsModelRequest(page, 2);
  await resolveOptionsModelRequest(page, 3, ['zen-model']);
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(6);
  await resolveOptionsModelRequest(page, 4, ['go-model']);
  await resolveOptionsModelRequest(page, 5, ['zen-model']);
  await expect(opencodeRow.getByRole('alert')).toHaveCount(0);
});

// UI-24, UI-58, FR-UI-01, FR-UI-04, TR-61; C-29, C-42, C-62: the derived provider display sits above the
// default-model select showing the selected provider ID or C-62; option labels stay model names.
test('TestOptionsPage_DefaultModel_Selected_ProviderDisplayed', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'deepseek' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: ['deepseek', 'other'],
  });
  const page = await openOptions(extensionContext);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  const section = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '預設模型' }) });
  const provider = section.locator('output');
  const model = page.getByLabel('預設模型');
  await expect(section.getByText('服務提供者')).toBeVisible();
  await expect(provider).toHaveAccessibleName('服務提供者');
  await expect(provider).toHaveText('opencode-go');
  await expect(model).toHaveValue('opencode-go/deepseek');
  await expect(model.locator('option:checked')).toHaveText('deepseek');

  const options = await model.locator('option').evaluateAll((entries) =>
    entries.map((entry) => ({
      value: (entry as HTMLOptionElement).value,
      text: entry.textContent?.trim() ?? '',
    })),
  );
  expect(options).toContainEqual({ value: 'opencode-go/deepseek', text: 'deepseek' });
  expect(options).toContainEqual({ value: 'opencode-go/other', text: 'other' });
  expect(options).toContainEqual({ value: 'opencode-zen/deepseek', text: 'deepseek' });

  await model.selectOption('opencode-go/other');
  await expect(model).toHaveValue('opencode-go/other');
  await expect(provider).toHaveText('opencode-go');
  await expect
    .poll(async () => {
      const stored = ((await readStorage(extensionContext)).settings ?? {}) as {
        activeModel?: unknown;
      };
      return stored.activeModel;
    })
    .toEqual({ provider: 'opencode-go', model: 'other' });

  await model.selectOption('opencode-zen/deepseek');
  await expect(model).toHaveValue('opencode-zen/deepseek');
  await expect(provider).toHaveText('opencode-zen');
  await expect(model.locator('option[value="opencode-go/other"]')).toHaveText('other');
  await expect
    .poll(async () => {
      const stored = ((await readStorage(extensionContext)).settings ?? {}) as {
        activeModel?: unknown;
      };
      return stored.activeModel;
    })
    .toEqual({ provider: 'opencode-zen', model: 'deepseek' });

  await model.selectOption('');
  await expect(model).toHaveValue('');
  await expect(provider).toHaveText('未選擇');
  await expect
    .poll(async () => {
      const stored = ((await readStorage(extensionContext)).settings ?? {}) as {
        activeModel?: unknown;
      };
      return stored.activeModel;
    })
    .toBeNull();
});

// FR-KEY-10, TR-116, UI-11, UI-24; C-01, C-29, C-30, C-62: choosing C-62 clears the stored default model
// so a new tab starts with no provider or model selected.
test('TestOptionsPage_ModelUnset_Chosen_Cleared', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openOptions(extensionContext);
  const model = page.getByLabel('預設模型');
  await expect(model).toHaveValue('opencode-go/mock-model');

  await model.selectOption('');
  await expect(model).toHaveValue('');
  await expect
    .poll(async () => {
      const stored = ((await readStorage(extensionContext)).settings ?? {}) as {
        activeModel?: unknown;
      };
      return stored.activeModel;
    })
    .toBeNull();

  const callsBefore = await providerCalls(extensionContext);
  const episode = await openEpisode(extensionContext, {
    url: 'https://kakuyomu.jp/works/101/episodes/7',
    html: kakuyomuEpisodeHtml(['これはテストの段落です。']),
  });
  const popup = await openPopup(extensionContext, { target: episode });
  await expect(popup.getByLabel('服務提供者')).toHaveValue('');
  await expect(popup.getByLabel('服務提供者').locator('option:checked')).toHaveText('未選擇');
  await expect(popup.getByLabel('模型')).toHaveValue('');
  await expect(popup.getByLabel('模型')).toBeDisabled();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
  expect(await providerCalls(extensionContext)).toHaveLength(callsBefore.length);
});

// FR-KEY-01, FR-KEY-06, FR-KEY-07, FR-KEY-13, FR-KEY-16, TR-49, TR-63, TR-79, TR-117, TR-119, UI-11, UI-46, UI-24; C-42,
// C-77, C-78, C-79: the C-79 refresh refetches all keyed providers independently, shows one
// provider's failure on its key row, keeps other model groups, and keeps the stored default
// on a list failure.
test('TestOptionsPage_RefreshModels_Clicked_RefetchesIndependentlyAndKeepsDefaultOnFailure', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-zen', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: ['mock-model'],
    modelsFailFor: ['/inference/go/v1/models'],
  });
  const page = await openOptions(extensionContext);
  const model = page.getByLabel('預設模型');
  const modelSection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '預設模型' }) });
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(model).toHaveValue('opencode-zen/mock-model');
  const refresh = modelSection.getByRole('button', { name: '重新整理模型清單' });
  await expect(refresh).toBeVisible();
  const opencodeRow = keyRow(page, 'opencode');
  const geminiRow = keyRow(page, 'gemini');
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(geminiRow.getByRole('alert')).toHaveCount(0);
  await expect(modelSection.getByRole('alert')).toHaveCount(0);
  const before = (await providerCalls(extensionContext)).filter((call) => call.method === 'GET');
  expect(before).toHaveLength(3);

  await refresh.click();
  await expect
    .poll(
      async () =>
        (await providerCalls(extensionContext)).filter((call) => call.method === 'GET').length,
    )
    .toBe(6);
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(geminiRow.getByRole('alert')).toHaveCount(0);
  await expect(modelSection.getByRole('alert')).toHaveCount(0);
  await expect(model).toHaveValue('opencode-zen/mock-model');
  const values = await model
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  expect(values).toContain('opencode-zen/mock-model');
  expect(values).toContain('gemini/mock-model');
  const urls = (await providerCalls(extensionContext))
    .filter((call) => call.method === 'GET')
    .map((call) => call.url);
  expect(urls.filter((url) => url.includes('/inference/go/v1/models'))).toHaveLength(2);
  expect(urls.filter((url) => url === 'https://opencode.ai/inference/v1/models')).toHaveLength(2);
  expect(
    urls.filter((url) => url.startsWith('https://generativelanguage.googleapis.com/')),
  ).toHaveLength(2);
});

// FR-KEY-01, FR-KEY-12, FR-KEY-18, TR-120, UI-24; C-42, C-62: a successful changed list that omits
// an unavailable default clears it to C-62 while other valid model groups remain.
test('TestOptionsPage_ModelsChanged_Opened_ClearsUnavailableDefaultAndKeepsGroups', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-zen', model: 'old-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: ['new-model'],
  });
  const page = await openOptions(extensionContext);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const model = page.getByLabel('預設模型');
  await expect(model).toHaveValue('');
  await expect(model.locator('option:checked')).toHaveText('未選擇');
  const values = await model
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  expect(values).toContain('opencode-zen/new-model');
  expect(values).toContain('gemini/new-model');
  expect(values).not.toContain('opencode-zen/old-model');
  expect((await readStorage(extensionContext)).settings).toMatchObject({ activeModel: null });
});

// FR-KEY-01, FR-KEY-12, FR-KEY-18, TR-120, UI-24; C-42, C-62: a successful empty list clears an
// unavailable default to C-62 without an error message.
test('TestOptionsPage_ModelsEmpty_Opened_ClearsDefaultWithoutError', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'gemini', model: 'old-model' },
      defaultStyle: null,
    },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }], models: [] });
  const page = await openOptions(extensionContext);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const model = page.getByLabel('預設模型');
  await expect(model).toHaveValue('');
  await expect(model.locator('option:checked')).toHaveText('未選擇');
  expect((await readStorage(extensionContext)).settings).toMatchObject({ activeModel: null });
});

// FR-KEY-09, FR-KEY-13, TR-64, TR-119, TR-131, UI-11, UI-46; C-77, C-78: one provider's
// list failure survives another's success, and deleting its key clears the default and message.
test('TestOptionsPage_ModelListPartFailed_Read_KeptAndCleared', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    modelsFailFor: ['/inference/go/v1/models'],
  });
  const page = await openOptions(extensionContext);
  const opencodeRow = keyRow(page, 'opencode');
  // The go list fails, the zen and gemini lists succeed, and the failure stays on the opencode row.
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(page.getByLabel('預設模型')).toHaveValue('opencode-go/mock-model');

  // Deleting the OpenCode key clears both OpenCode lists; Gemini's later successful read clears the message.
  await opencodeRow.getByRole('button', { name: '刪除 opencode' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('預設模型')).toHaveValue('');
  await expect
    .poll(async () => {
      const stored = ((await readStorage(extensionContext)).settings ?? {}) as {
        activeModel?: unknown;
      };
      return stored.activeModel;
    })
    .toBeNull();
});

// FR-KEY-01, FR-KEY-03, TR-24, TR-80, UI-26; C-09, C-18, C-40: a replaced key is the one
// the next request uses.
test('TestOptionsPage_KeyReplaced_Run_UsesNewKey', async ({ extensionContext }) => {
  const url = 'https://kakuyomu.jp/works/1/episodes/2';
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
  const page = await openOptions(extensionContext);
  const keySection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'API 金鑰' }) });

  await page.getByRole('button', { name: '編輯 opencode' }).click();
  await page.getByLabel('API 金鑰 opencode').fill('sk-replaced-9876543210');
  await keySection.getByRole('button', { name: '儲存' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['key:opencode'])
    .toBe('sk-replaced-9876543210');

  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const episode = await openEpisode(extensionContext, {
    url,
    html: kakuyomuEpisodeHtml(['段落一']),
  });
  const tabId = await tabIdOf(extensionContext, url);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(episode.locator('.bunkodeck-translation').first()).toBeVisible();
  const call = (await providerCalls(extensionContext)).find((entry) => entry.method === 'POST');
  expect(call?.headers.authorization).toBe('Bearer sk-replaced-9876543210');
});

// FR-KEY-01, FR-KEY-02, FR-KEY-08, TR-22, TR-24, TR-68, TR-80, UI-11, UI-25, UI-26, UI-36;
// C-09, C-18, C-19, C-20, C-40, C-73, C-76: the Vercel key saves, replaces, shows its masked
// hint, clears its model cache and deletes with confirmation.
test('TestOptionsPage_VercelKey_SavedReplacedDeleted_StoredAndHinted', async ({
  extensionContext,
}) => {
  const vercelModel = {
    id: 'vercel-model',
    type: 'language',
    modalities: { output: ['text'] },
  };
  await seedStorage(extensionContext, {
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: [vercelModel],
  });
  const page = await openOptions(extensionContext);
  const keySection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'API 金鑰' }) });
  const vercelRow = keyRow(page, 'vercel');

  await vercelRow.getByRole('button', { name: '編輯 vercel' }).click();
  await page.getByLabel('API 金鑰 vercel').fill('sk-vercel-first-1111');
  await keySection.getByRole('button', { name: '儲存' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['key:vercel'])
    .toBe('sk-vercel-first-1111');
  expect((await readStorage(extensionContext))['keyHint:vercel']).toEqual({
    version: 1,
    present: true,
    last4: '1111',
  });
  await expect(vercelRow).toContainText('••••••••1111');
  await expect
    .poll(async () =>
      (await providerCalls(extensionContext)).some(
        (call) =>
          call.url === 'https://ai-gateway.vercel.sh/v1/models' &&
          call.headers.authorization === 'Bearer sk-vercel-first-1111',
      ),
    )
    .toBe(true);

  await vercelRow.getByRole('button', { name: '編輯 vercel' }).click();
  await page.getByLabel('API 金鑰 vercel').fill('sk-vercel-second-2222');
  await keySection.getByRole('button', { name: '儲存' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['key:vercel'])
    .toBe('sk-vercel-second-2222');
  expect((await readStorage(extensionContext))['keyHint:vercel']).toEqual({
    version: 1,
    present: true,
    last4: '2222',
  });
  await expect(vercelRow).toContainText('••••••••2222');
  await expect(vercelRow).not.toContainText('1111');

  await vercelRow.getByRole('button', { name: '刪除 vercel' }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定刪除 vercel 的 API 金鑰？');
  await confirmDialog.getByRole('button', { name: '刪除' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['key:vercel'])
    .toBeUndefined();
  expect((await readStorage(extensionContext))['keyHint:vercel']).toBeUndefined();
  await expect(vercelRow).toContainText('未設定');
  await expect(vercelRow.getByRole('button', { name: '刪除 vercel' })).toBeDisabled();
});

// FR-KEY-01, FR-KEY-03, TR-19, TR-22, TR-24, TR-63, TR-114, TR-118, UI-11, UI-25; C-09, C-18, C-40:
// a replaced Vercel key is used by the next model-list and translation request.
test('TestOptionsPage_VercelKeyReplaced_Run_UsesNewKey', async ({ extensionContext }) => {
  const url = 'https://kakuyomu.jp/works/1/episodes/2';
  const replacedKey = 'sk-vercel-replaced-9876543210';
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'vercel', model: 'vercel-model' },
      defaultStyle: null,
    },
    'key:vercel': 'sk-vercel-old-0123456789',
    'keyHint:vercel': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: [{ id: 'vercel-model', type: 'language' }],
  });
  const page = await openOptions(extensionContext);
  const keySection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'API 金鑰' }) });

  await page.getByRole('button', { name: '編輯 vercel' }).click();
  await page.getByLabel('API 金鑰 vercel').fill(replacedKey);
  await keySection.getByRole('button', { name: '儲存' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['key:vercel'])
    .toBe(replacedKey);
  await expect
    .poll(async () =>
      (await providerCalls(extensionContext)).some(
        (call) =>
          call.url === 'https://ai-gateway.vercel.sh/v1/models' &&
          call.headers.authorization === `Bearer ${replacedKey}`,
      ),
    )
    .toBe(true);

  const episode = await openEpisode(extensionContext, {
    url,
    html: kakuyomuEpisodeHtml(['段落一']),
  });
  const tabId = await tabIdOf(extensionContext, url);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await expect(episode.locator('.bunkodeck-translation').first()).toBeVisible();
  const call = (await providerCalls(extensionContext)).find(
    (entry) => entry.method === 'POST' && entry.url.includes('/v4/ai/'),
  );
  expect(call?.url).toBe('https://ai-gateway.vercel.sh/v4/ai/language-model');
  expect(call?.headers.authorization).toBe(`Bearer ${replacedKey}`);
});

// FR-KEY-01, FR-KEY-07, FR-KEY-13, TR-19, TR-63, TR-64, TR-79, TR-115, TR-117, TR-119, UI-11, UI-46, UI-25;
// C-09, C-42, C-77, C-78, C-79: a Vercel model-list failure shows on the Vercel key row, keeps
// the stored default, and a successful refresh clears the row alert and lists the model.
test('TestOptionsPage_VercelModelListFailed_Refreshed_ClearedAndListed', async ({
  extensionContext,
}) => {
  const vercelModel = {
    id: 'vercel-model',
    type: 'language',
    modalities: { output: ['text'] },
  };
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'vercel', model: 'vercel-model' },
      defaultStyle: null,
    },
    'key:vercel': 'sk-vercel-0123456789',
    'keyHint:vercel': { version: 1, present: true, last4: '6789' },
  });
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: [vercelModel],
    modelsFailFor: ['ai-gateway.vercel.sh/v1/models'],
  });
  const page = await openOptions(extensionContext);
  const vercelRow = keyRow(page, 'vercel');
  const modelSection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '預設模型' }) });
  const model = page.getByLabel('預設模型');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(vercelRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(modelSection.getByRole('alert')).toHaveCount(0);
  await expect(model).toHaveValue('vercel/vercel-model');
  const failedCalls = await providerCalls(extensionContext);
  expect(
    failedCalls.some(
      (call) =>
        call.url === 'https://ai-gateway.vercel.sh/v1/models' &&
        call.headers.authorization === 'Bearer sk-vercel-0123456789',
    ),
  ).toBe(true);

  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    models: [vercelModel],
  });
  await modelSection.getByRole('button', { name: '重新整理模型清單' }).click();
  await expect(vercelRow.getByRole('alert')).toHaveCount(0);
  await expect(modelSection.getByRole('alert')).toHaveCount(0);
  await expect(model.locator('option[value="vercel/vercel-model"]')).toHaveCount(1);
  await expect(model).toHaveValue('vercel/vercel-model');
  expect(
    (await providerCalls(extensionContext)).some(
      (call) =>
        call.url === 'https://ai-gateway.vercel.sh/v1/models' &&
        call.headers.authorization === 'Bearer sk-vercel-0123456789',
    ),
  ).toBe(true);
});

// FR-CAT-01, FR-CAT-02, FR-CAT-12, FR-CAT-13, FR-CAT-14, TR-49, TR-81, UI-30, UI-45;
// C-18, C-22, C-24, C-32, C-59, C-60, C-61: a new catalog is created through the editor
// and reopened with its values.
test('TestCatalogEditor_NewCatalog_SavedAndReopened_KeepsValues', async ({ extensionContext }) => {
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();

  await dialog.getByLabel('名稱').fill('作品一');
  await dialog.getByLabel('翻譯風格').fill('風格一');
  await dialog.getByLabel('原文', { exact: true }).fill('勇者');
  await dialog.getByLabel('譯文', { exact: true }).fill('勇士');
  await dialog.getByRole('button', { name: '新增詞彙' }).click();
  await dialog.getByLabel('備註').fill('語調冷靜');
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(dialog).toBeHidden();

  expect((await readStorage(extensionContext))['catalog:kakuyomu:101']).toMatchObject({
    name: '作品一',
    style: '風格一',
    notes: '語調冷靜',
    terms: [['勇者', '勇士']],
  });

  const reopened = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const reopenedDialog = reopened.locator('dialog[open]');
  await expect(reopenedDialog.getByLabel('名稱')).toHaveValue('作品一');
  await expect(reopenedDialog.getByLabel('翻譯風格')).toHaveValue('風格一');
  await expect(reopenedDialog.getByLabel('原文 1')).toHaveValue('勇者');
  await expect(reopenedDialog.getByLabel('譯文 1')).toHaveValue('勇士');
  await expect(reopenedDialog.getByLabel('備註')).toHaveValue('語調冷靜');
});

// FR-CAT-01, TR-129, UI-30; C-39, C-59: a new catalog opened from the popup uses the work title as its default name.
test('TestCatalogEditor_NewCatalogFromPopup_Opened_PrefillsWorkTitle', async ({
  extensionContext,
}) => {
  const episode = await openEpisode(extensionContext, {
    url: 'https://kakuyomu.jp/works/101/episodes/202',
    html: kakuyomuEpisodeHtml(['段落一']),
  });
  const popup = await openPopup(extensionContext, { target: episode });
  const optionsPromise = extensionContext.waitForEvent('page');
  await popup.getByRole('button', { name: '建立譯文規則' }).click();
  const options = await optionsPromise;
  const dialog = options.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveValue('作品名');
});

// FR-CAT-01, TR-129, UI-30; C-39, C-59: without a work title, a new catalog from the popup uses the work ID.
test('TestCatalogEditor_NewCatalogFromPopup_NoWorkTitle_FallsBackToWorkID', async ({
  extensionContext,
}) => {
  const html = kakuyomuEpisodeHtml(['段落一']).replace(
    '      <p id="contentMain-header-workTitle">作品名</p>\n',
    '',
  );
  const episode = await openEpisode(extensionContext, {
    url: 'https://kakuyomu.jp/works/101/episodes/202',
    html,
  });
  const popup = await openPopup(extensionContext, { target: episode });
  const optionsPromise = extensionContext.waitForEvent('page');
  await popup.getByRole('button', { name: '建立譯文規則' }).click();
  const options = await optionsPromise;
  const dialog = options.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveValue('101');
});

// FR-CAT-01, FR-UI-04, TR-129, UI-30; C-59: an existing catalog keeps its stored name even when the anchor carries a work title.
test('TestCatalogEditor_ExistingCatalog_Opened_KeepsStoredName', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ name: '既有作品' }),
  });
  const page = await openOptions(
    extensionContext,
    `#catalog/kakuyomu/101?workTitle=${encodeURIComponent('作品名')}`,
  );
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveValue('既有作品');
});

// FR-CAT-02, TR-49, UI-45, UI-63; C-22, C-60, C-61:
// the new-term inputs are optional, Enter adds only when both values are present, and a valid add resets them.
test('TestCatalogEditor_NewTerm_EnterPressed_AddsOnlyWhenBothEntered', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const source = dialog.getByLabel('原文', { exact: true });
  const target = dialog.getByLabel('譯文', { exact: true });
  const add = dialog.getByRole('button', { name: '新增詞彙' });
  await expect(source).not.toHaveAttribute('required');
  await expect(target).not.toHaveAttribute('required');
  await expect(add).toBeDisabled();

  await source.fill('勇者');
  await expect(add).toBeDisabled();
  await source.press('Enter');
  await expect(dialog.getByLabel('原文 1')).toHaveCount(0);
  await expect(source).toHaveValue('勇者');

  await target.fill('勇士');
  await expect(add).toBeEnabled();
  await target.press('Enter');
  await expect(dialog.getByLabel('原文 1')).toHaveValue('勇者');
  await expect(dialog.getByLabel('譯文 1')).toHaveValue('勇士');
  await expect(source).toHaveValue('');
  await expect(target).toHaveValue('');
  await expect(add).toBeDisabled();

  await source.fill('魔王');
  await target.fill('魔王');
  await source.press('Enter');
  await expect(dialog.getByLabel('原文 2')).toHaveValue('魔王');
  await expect(dialog.getByLabel('譯文 2')).toHaveValue('魔王');
});

// FR-CAT-02, UI-45, UI-64; C-60, C-61: five existing terms fit in the term list area without scrolling.
test('TestCatalogEditor_FiveStoredTerms_Opened_FitWithoutScrolling', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ terms: termPairs(5) }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const metrics = await termListMetrics(dialog);
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight);
});

// FR-CAT-02, UI-45, UI-64; C-60, C-61: a sixth existing term overflows and scrolls inside the term list.
test('TestCatalogEditor_SixStoredTerms_Opened_RequireScrolling', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ terms: termPairs(6) }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const metrics = await termListMetrics(dialog);
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
});

// FR-CAT-02, UI-45, UI-64; C-22, C-60, C-61: adding through the add button scrolls the overflowing
// term list to the added term without moving focus to it or scrolling the outer dialog.
test('TestCatalogEditor_AddTermButton_OverflowingTermList_ScrollsAddedTermIntoView', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ terms: termPairs(6) }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const source = dialog.getByLabel('原文', { exact: true });
  const target = dialog.getByLabel('譯文', { exact: true });
  const add = dialog.getByRole('button', { name: '新增詞彙' });
  await source.fill('新語');
  await target.fill('新訳');
  const dialogScrollBefore = await dialog.evaluate((element) => element.scrollTop);
  await add.click();
  const added = dialog.getByLabel('原文 7');
  await expect(added).toHaveValue('新語');
  await expect(dialog.getByLabel('譯文 7')).toHaveValue('新訳');
  await expect(source).toHaveValue('');
  await expect(target).toHaveValue('');
  await expect.poll(async () => isTermInputVisibleInList(added)).toBe(true);
  await expect(added).not.toBeFocused();
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(dialogScrollBefore);
});

// FR-CAT-02, UI-45, UI-64; C-22, C-60, C-61: Enter-to-add scrolls the overflowing term list to the
// added term while keeping focus in the new-term input.
test('TestCatalogEditor_EnterKey_OverflowingTermList_ScrollsAddedTermIntoView', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ terms: termPairs(6) }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const source = dialog.getByLabel('原文', { exact: true });
  const target = dialog.getByLabel('譯文', { exact: true });
  await source.fill('新語');
  await target.fill('新訳');
  const dialogScrollBefore = await dialog.evaluate((element) => element.scrollTop);
  await target.press('Enter');
  const added = dialog.getByLabel('原文 7');
  await expect(added).toHaveValue('新語');
  await expect(dialog.getByLabel('譯文 7')).toHaveValue('新訳');
  await expect(source).toHaveValue('');
  await expect(target).toHaveValue('');
  await expect(target).toBeFocused();
  await expect.poll(async () => isTermInputVisibleInList(added)).toBe(true);
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(dialogScrollBefore);
});

// FR-CAT-01, TR-46, TR-49, TR-81, UI-44, UI-45; C-18, C-59:
// overlapping catalog opens resolve out of order and the latest target stays open.
test('TestCatalogEditor_OpenWork_Overlapping_KeepsLatestTarget', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ name: '作品一' }),
    'catalog:kakuyomu:102': catalogRecord({ workId: '102', name: '作品二' }),
  });
  const page = await optionsPage(extensionContext, {
    gateCatalogReads: true,
    hash: '#catalog/kakuyomu/101',
  });
  const editSecond = page.getByRole('button', { name: '編輯 作品二' });
  await expect(editSecond).toBeVisible();
  await expect.poll(async () => (await optionsCatalogRequests(page)).length).toBe(1);

  await editSecond.click();
  await expect.poll(async () => (await optionsCatalogRequests(page)).length).toBe(2);
  const requests = await optionsCatalogRequests(page);
  expect(requests).toEqual([
    { site: 'kakuyomu', workId: '101' },
    { site: 'kakuyomu', workId: '102' },
  ]);

  await releaseOptionsCatalogRequest(page, 1);
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('kakuyomu / 102')).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveValue('作品二');

  await releaseOptionsCatalogRequest(page, 0);
  await expect(dialog.getByText('kakuyomu / 102')).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveValue('作品二');
});

// FR-CAT-01, FR-CAT-10, TR-46, TR-49, TR-81, UI-44, UI-45; C-18, C-59:
// a pending catalog open resolving after an import leaves the imported draft open.
test('TestCatalogEditor_ImportDuringPendingOpen_Opened_KeepsImportedDraft', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ name: '作品一' }),
  });
  const page = await optionsPage(extensionContext, {
    gateCatalogReads: true,
    hash: '#catalog/kakuyomu/101',
  });
  await expect.poll(async () => (await optionsCatalogRequests(page)).length).toBe(1);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogRecord({ workId: '103', name: '匯入作品' }))),
  });
  await expect.poll(async () => (await optionsCatalogRequests(page)).length).toBe(2);

  await releaseOptionsCatalogRequest(page, 1);
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('kakuyomu / 103')).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveValue('匯入作品');

  await releaseOptionsCatalogRequest(page, 0);
  await expect(dialog.getByText('kakuyomu / 103')).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveValue('匯入作品');
});

// FR-CAT-05, UI-45; C-18, C-38: a moved term keeps its new order after the save and the reopen.
test('TestCatalogEditor_TermMoved_Saved_OrderKeptAfterReopen', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({
      terms: [
        ['一', '壹'],
        ['二', '貳'],
      ],
    }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');

  await dialog.getByRole('button', { name: '下移 1' }).click();
  await expect(dialog.getByLabel('原文 1')).toHaveValue('二');
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(
      async () =>
        ((await readStorage(extensionContext))['catalog:kakuyomu:101'] as { terms: unknown }).terms,
    )
    .toEqual([
      ['二', '貳'],
      ['一', '壹'],
    ]);

  const reopened = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  await expect(reopened.locator('dialog[open]').getByLabel('原文 1')).toHaveValue('二');
});

// FR-CAT-01, FR-CAT-08, TR-49, TR-81, UI-44, UI-27, UI-32; C-18, C-20, C-71: a stored
// catalog is renamed and deleted through the editor.
test('TestCatalogEditor_RenamedAndDeleted_Saved_ReplacedAndRemoved', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');

  await dialog.getByLabel('名稱').fill('作品二');
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(
      async () =>
        ((await readStorage(extensionContext))['catalog:kakuyomu:101'] as { name: string }).name,
    )
    .toBe('作品二');

  const reopened = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const reopenedDialog = reopened.locator('dialog[open]');
  await expect(reopenedDialog.getByLabel('名稱')).toHaveValue('作品二');
  await reopenedDialog.getByRole('button', { name: '刪除', exact: true }).click();
  await reopened
    .getByRole('dialog')
    .filter({ hasText: '確定刪除譯文規則「作品二」？' })
    .getByRole('button', { name: '刪除' })
    .click();
  await expect(reopenedDialog).toBeHidden();
  await expect
    .poll(async () => (await readStorage(extensionContext))['catalog:kakuyomu:101'])
    .toBeUndefined();
});

// FR-VIEW-03, UI-23; C-04: the initial view chosen in Options is the view of a new tab.
test('TestOptionsPage_InitialView_Saved_NewTabStartsInIt', async ({ extensionContext }) => {
  const page = await openOptions(extensionContext);
  await page.getByRole('button', { name: '僅譯文' }).click();
  await expect
    .poll(async () => ((await readStorage(extensionContext)).settings as { view: string }).view)
    .toBe('translation');

  const episode = await openEpisode(extensionContext, {
    url: 'https://kakuyomu.jp/works/1/episodes/2',
    html: kakuyomuEpisodeHtml(['段落一']),
  });
  await expect(episode.locator('.bunkodeck')).toHaveAttribute('data-view', 'translation');
});

// FR-CACHE-03, FR-CACHE-05, TR-47, TR-82, UI-33; C-11, C-46, C-64: a time-range clear removes
// the old record and keeps the new one.
test('TestStorageSection_RangeChosen_Confirmed_ClearsOldOnly', async ({ extensionContext }) => {
  const now = Date.now();
  const record = (episodeId: string, updatedAtMs: number): Record<string, unknown> => ({
    ...storedTranslation,
    episodeId,
    updatedAtMs,
  });
  await seedStorage(extensionContext, {
    'translation:kakuyomu:101:1': record('1', now - 2 * 60 * 60 * 1000),
    'translation:kakuyomu:101:2': record('2', now),
  });
  const page = await openOptions(extensionContext);
  const storage = storageSection(page);

  await storage.getByLabel('清除範圍').selectOption({ label: '1 小時以前' });
  await storage.getByRole('button', { name: '清除翻譯' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '清除翻譯' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['translation:kakuyomu:101:1'])
    .toBeUndefined();
  expect((await readStorage(extensionContext))['translation:kakuyomu:101:2']).toBeDefined();
});

// FR-KEY-01, FR-KEY-07, FR-KEY-12, TR-49, TR-63, TR-79, TR-117, UI-03, UI-11, UI-24; C-42, C-62, C-79:
// options is ready while keyed model reads are pending, starts them concurrently, and
// disables C-79 while busy so repeated activations start no extra reads.
test('TestOptionsPage_SlowModelLists_Opened_ReadyConcurrentAndBusyRefresh', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-zen', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  const page = await optionsPage(extensionContext, { gateWorkerModels: true });
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('group', { name: '顯示模式' })).toBeVisible();
  await expect(page.getByLabel('預設模型')).toBeVisible();
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(3);
  expect(await optionsModelRequests(page)).toEqual(['opencode-go', 'opencode-zen', 'gemini']);
  const refresh = page.getByRole('button', { name: '重新整理模型清單' });
  await expect(refresh).toBeDisabled();
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await refresh.dispatchEvent('click');
  await refresh.dispatchEvent('click');
  expect(await optionsModelRequests(page)).toHaveLength(3);

  await resolveOptionsModelRequest(page, 0, ['go-model']);
  await resolveOptionsModelRequest(page, 1, ['mock-model']);
  await resolveOptionsModelRequest(page, 2, ['gemini-model']);
  await expect(refresh).toBeEnabled();
  await expect(refresh).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByLabel('預設模型')).toHaveValue('opencode-zen/mock-model');

  await refresh.click();
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(6);
  await expect(refresh).toBeDisabled();
  await refresh.dispatchEvent('click');
  expect(await optionsModelRequests(page)).toHaveLength(6);
  await resolveOptionsModelRequest(page, 3, ['go-new']);
  await resolveOptionsModelRequest(page, 4, ['mock-model']);
  await resolveOptionsModelRequest(page, 5, ['gemini-new']);
  await expect(refresh).toBeEnabled();
});

// FR-KEY-06, FR-KEY-16, TR-49, TR-61, TR-65, UI-24; C-42, C-62:
// local mount reconciliation completes before ready while model reads remain pending.
test('TestOptionsPage_ReconciledDefault_Opened_ReadyBeforeModelReplies', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'stale-model' },
      defaultStyle: null,
    },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  const page = await optionsPage(extensionContext, { gateWorkerModels: true });
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  const model = page.getByLabel('預設模型');
  await expect(model).toHaveValue('');
  await expect(model.locator('option:checked')).toHaveText('未選擇');
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(1);
  expect((await readStorage(extensionContext)).settings).toMatchObject({ activeModel: null });
  await resolveOptionsModelRequest(page, 0, ['gemini-model']);
});

// FR-KEY-01, FR-KEY-06, FR-KEY-07, FR-KEY-13, FR-KEY-16, TR-49, TR-63, TR-79, TR-117, TR-119, UI-11, UI-46; C-77, C-78:
// partial model-list failures keep a failed provider's previous models while other
// providers update on refresh.
test('TestOptionsPage_PartialModelListFailure_Retried_KeepsPreviousLists', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-zen', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  const page = await optionsPage(extensionContext, { gateWorkerModels: true });
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(3);
  await failOptionsModelRequest(page, 0);
  await resolveOptionsModelRequest(page, 1, ['mock-model']);
  await resolveOptionsModelRequest(page, 2, ['gem-old']);
  const model = page.getByLabel('預設模型');
  const opencodeRow = keyRow(page, 'opencode');
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(model.locator('option[value="gemini/gem-old"]')).toHaveCount(1);
  await expect(model.locator('option[value="opencode-go/go-old"]')).toHaveCount(0);
  const refresh = page.getByRole('button', { name: '重新整理模型清單' });

  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(6);
  await resolveOptionsModelRequest(page, 3, ['go-old']);
  await resolveOptionsModelRequest(page, 4, ['mock-model']);
  await resolveOptionsModelRequest(page, 5, ['gem-old']);
  await expect(opencodeRow.getByRole('alert')).toHaveCount(0);
  await expect(model.locator('option[value="opencode-go/go-old"]')).toHaveCount(1);
  await expect(refresh).toBeEnabled();

  await refresh.click();
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(9);
  await failOptionsModelRequest(page, 6);
  await resolveOptionsModelRequest(page, 7, ['mock-model', 'zen-new']);
  await resolveOptionsModelRequest(page, 8, ['gem-new']);
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(model.locator('option[value="opencode-go/go-old"]')).toHaveCount(1);
  await expect(model.locator('option[value="opencode-zen/zen-new"]')).toHaveCount(1);
  await expect(model.locator('option[value="gemini/gem-new"]')).toHaveCount(1);
  await expect(model.locator('option[value="gemini/gem-old"]')).toHaveCount(0);
});

// FR-KEY-12, FR-KEY-13, FR-KEY-18, TR-119, TR-120, UI-24; C-42, C-62, C-77, C-78:
// a failed refresh leaves the stored default unchanged while a fresh successful list
// omitting the default clears it.
test('TestOptionsPage_DefaultModel_FailedRefreshKeeps_SuccessfulOmissionClears', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-zen', model: 'old-model' },
      defaultStyle: null,
    },
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  const page = await optionsPage(extensionContext, { gateWorkerModels: true });
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(3);
  await resolveOptionsModelRequest(page, 0, ['go-model']);
  await resolveOptionsModelRequest(page, 1, ['old-model']);
  await resolveOptionsModelRequest(page, 2, ['gem-model']);
  const model = page.getByLabel('預設模型');
  await expect(model).toHaveValue('opencode-zen/old-model');
  const refresh = page.getByRole('button', { name: '重新整理模型清單' });
  await expect(refresh).toBeEnabled();

  await refresh.click();
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(6);
  await resolveOptionsModelRequest(page, 3, ['go-model']);
  await failOptionsModelRequest(page, 4);
  await resolveOptionsModelRequest(page, 5, ['gem-model']);
  await expect(refresh).toBeEnabled();
  await expect(model).toHaveValue('opencode-zen/old-model');
  await expect
    .poll(async () => {
      const stored = (await readStorage(extensionContext)).settings as {
        activeModel?: { provider: string; model: string } | null;
      };
      return stored.activeModel;
    })
    .toEqual({ provider: 'opencode-zen', model: 'old-model' });

  await refresh.click();
  await expect.poll(async () => (await optionsModelRequests(page)).length).toBe(9);
  await resolveOptionsModelRequest(page, 6, ['go-model']);
  await resolveOptionsModelRequest(page, 7, ['new-model']);
  await resolveOptionsModelRequest(page, 8, ['gem-model']);
  await expect(refresh).toBeEnabled();
  await expect(model).toHaveValue('');
  await expect(model.locator('option:checked')).toHaveText('未選擇');
  await expect
    .poll(async () => {
      const stored = (await readStorage(extensionContext)).settings as {
        activeModel?: unknown;
      };
      return stored.activeModel;
    })
    .toBeNull();
});

// UI-60, UI-61: the catalog list keeps its action column anchored at the row end, spans
// the empty-state row across the table, and paints its sticky header with the page background.
test('TestCatalogTable_EmptyAndPopulated_Read_AnchoringAndStickySurface', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  const emptyTable = page.getByRole('table');
  await expect(emptyTable.locator('tbody td').first()).toHaveAttribute('colspan', '2');
  await expect(page.getByText('尚無譯文規則')).toBeVisible();

  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ name: '作品一' }),
    'catalog:kakuyomu:102': catalogRecord({ workId: '102', name: 'x'.repeat(80) }),
  });
  await page.reload();
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  const report = await page.evaluate(() => {
    const table = document.querySelector('table.list');
    if (table === null) {
      throw new Error('missing catalog table');
    }
    const header = table.querySelector('thead th.action');
    const firstAction = table.querySelector('tbody td.action');
    const root = getComputedStyle(document.documentElement);
    const probe = document.createElement('div');
    document.body.append(probe);
    probe.style.backgroundColor = root.getPropertyValue('--bd-background').trim();
    const background = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = root.getPropertyValue('--bd-surface').trim();
    const surface = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const tableRect = table.getBoundingClientRect();
    return {
      rows: table.querySelectorAll('tbody tr').length,
      tableRight: tableRect.right,
      headerRight: header?.getBoundingClientRect().right ?? 0,
      actionRight: firstAction?.getBoundingClientRect().right ?? 0,
      headerBackground: header ? getComputedStyle(header).backgroundColor : '',
      background,
      surface,
    };
  });
  expect(report.rows).toBe(2);
  expect(Math.abs(report.tableRight - report.headerRight)).toBeLessThan(1);
  expect(Math.abs(report.tableRight - report.actionRight)).toBeLessThan(1);
  expect(report.headerBackground).toBe(report.background);
  expect(report.headerBackground).not.toBe(report.surface);
});

// UI-62: the discard-only editor offers export before delete.
test('TestCatalogEditor_DiscardOnly_Opened_OffersExportBeforeDelete', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ workId: '999' }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  const exportButton = dialog.getByRole('button', { name: '匯出' });
  const deleteButton = dialog.getByRole('button', { name: '刪除', exact: true });
  await expect(exportButton).toBeVisible();
  await expect(deleteButton).toBeVisible();
  const exportBox = await exportButton.boundingBox();
  const deleteBox = await deleteButton.boundingBox();
  if (exportBox === null || deleteBox === null) {
    throw new Error('missing discard-only actions');
  }
  expect(exportBox.x).toBeLessThan(deleteBox.x);
});

// UI-63, UI-65: the term table is one semantic table in the scroll area with sticky header
// and footer, aligned columns, equal row spacing and opaque sticky backgrounds.
test('TestCatalogEditor_TermTable_Opened_StickyAlignedAndOpaque', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({
      terms: [
        ['一', '壹'],
        ['二', '貳'],
      ],
    }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const report = await dialog.evaluate((dialogElement) => {
    const table = dialogElement.querySelector('.scroll table');
    const scroll = table?.parentElement ?? null;
    const heading = [...dialogElement.querySelectorAll('h3')].find(
      (element) => element.textContent === '詞彙表',
    );
    const thead = table?.querySelector('thead');
    const tfoot = table?.querySelector('tfoot');
    const rows = [...(table?.querySelectorAll('tbody tr') ?? [])];
    const firstRow = rows[0];
    const secondRow = rows[1];
    const newRow = tfoot?.querySelector('tr');
    const rect = (element: Element | null | undefined) => element?.getBoundingClientRect() ?? null;
    const firstInputs = [...(firstRow?.querySelectorAll('input') ?? [])];
    const newInputs = [...(newRow?.querySelectorAll('input') ?? [])];
    const firstSource = rect(firstInputs[0]);
    const newSource = rect(newInputs[0]);
    const firstTarget = rect(firstInputs[1]);
    const newTarget = rect(newInputs[1]);
    const row1 = rect(firstRow);
    const row2 = rect(secondRow);
    const footRow = rect(newRow);
    const head = rect(thead);
    const headerCell = thead?.querySelector('th');
    const footerCell = tfoot?.querySelector('td');
    return {
      tableCount: dialogElement.querySelectorAll('.scroll table').length,
      headingOutsideScroll: heading !== undefined && scroll !== null && !scroll.contains(heading),
      headerPosition: headerCell ? getComputedStyle(headerCell).position : '',
      footerPosition: footerCell ? getComputedStyle(footerCell).position : '',
      headerBackground: headerCell ? getComputedStyle(headerCell).backgroundColor : '',
      footerBackground: footerCell ? getComputedStyle(footerCell).backgroundColor : '',
      sourceAlign:
        firstSource !== null && newSource !== null
          ? Math.abs(firstSource.x - newSource.x)
          : Number.POSITIVE_INFINITY,
      targetAlign:
        firstTarget !== null && newTarget !== null
          ? Math.abs(firstTarget.x - newTarget.x)
          : Number.POSITIVE_INFINITY,
      headerGap:
        row1 !== null && head !== null
          ? Math.abs(row1.top - head.bottom)
          : Number.POSITIVE_INFINITY,
      rowGap: row1 !== null && row2 !== null ? row2.top - row1.bottom : Number.POSITIVE_INFINITY,
      footerGap:
        row2 !== null && footRow !== null ? footRow.top - row2.bottom : Number.POSITIVE_INFINITY,
    };
  });
  expect(report.tableCount).toBe(1);
  expect(report.headingOutsideScroll).toBe(true);
  expect(report.headerPosition).toBe('sticky');
  expect(report.footerPosition).toBe('sticky');
  expect(report.headerBackground).not.toBe('rgba(0, 0, 0, 0)');
  expect(report.footerBackground).not.toBe('rgba(0, 0, 0, 0)');
  expect(report.sourceAlign).toBeLessThan(1);
  expect(report.targetAlign).toBeLessThan(1);
  expect(report.headerGap).toBeLessThan(1);
  expect(Math.abs(report.rowGap - report.footerGap)).toBeLessThan(1);
});

// UI-66: the catalog editor footer puts delete at the left and save then cancel at the right,
// and the replace action uses the filled danger style.
test('TestCatalogEditor_Footer_Opened_LayoutAndDangerReplace', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogRecord({ name: '匯入作品' }))),
  });
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const replace = dialog.getByRole('button', { name: '取代' });
  const cancel = dialog.getByRole('button', { name: '取消' });
  const deleteButton = dialog.getByRole('button', { name: '刪除', exact: true });
  await expect(replace).toHaveClass(/\bdanger\b/);
  await expect(cancel).not.toHaveClass(/\bdanger\b/);
  const replaceBox = await replace.boundingBox();
  const cancelBox = await cancel.boundingBox();
  const deleteBox = await deleteButton.boundingBox();
  if (replaceBox === null || cancelBox === null || deleteBox === null) {
    throw new Error('missing footer actions');
  }
  expect(deleteBox.x).toBeLessThan(replaceBox.x);
  expect(replaceBox.x).toBeLessThan(cancelBox.x);
  expect(Math.abs(replaceBox.y - cancelBox.y)).toBeLessThan(1);
});
