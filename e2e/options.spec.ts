import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, optionsPage, releaseWorkerReplies, test, workerOf } from './fixtures';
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
import { resolvedBackground } from './tokens';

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

/** The stored translation the storage section clears. */
const storedTranslation = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '7',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  paragraphs: [{ id: '7:0', text: 'これは測試訳です。' }],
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

/** A colour token of the options page, resolved to its computed form. */
async function resolvedColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, token);
}

// NFR-UI-01, TR-49: deleting a catalog row opens the confirm modal with action before cancel.
test('TestCatalogSection_Delete_Clicked_ConfirmModal', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  const row = page.locator('tbody tr').filter({ hasText: '作品一' });
  const trigger = row.getByRole('button', { name: '刪除 作品一' });
  await expect(trigger).not.toHaveClass(/danger/);
  await trigger.click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog).toHaveAccessibleName('確定刪除譯文規則「作品一」？');
  await expect(confirmDialog.getByRole('heading')).toHaveCount(0);
  const confirm = confirmDialog.getByRole('button', { name: '刪除' });
  const cancel = confirmDialog.getByRole('button', { name: '取消' });
  await expect(confirm).toHaveClass(/danger/);
  expect(await confirm.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
    await resolvedBackground(page, '--bd-danger'),
  );
  const confirmBox = await confirm.boundingBox();
  const cancelBox = await cancel.boundingBox();
  if (confirmBox === null || cancelBox === null) {
    throw new Error('missing bounding box');
  }
  expect(confirmBox.x).toBeLessThan(cancelBox.x);
  await cancel.click();
  await expect(confirmDialog).toBeHidden();
  expect((await readStorage(extensionContext))['catalog:kakuyomu:101']).toBeDefined();
  await trigger.click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect
    .poll(async () => (await readStorage(extensionContext))['catalog:kakuyomu:101'])
    .toBeUndefined();
});

// NFR-UI-01, TR-49: the sticky catalog header uses the page background and the
// three action columns keep fixed widths as rows are added and removed.
test('TestCatalogSection_TableLayout_Opened_BackgroundAndFixedActionColumns', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  const section = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '譯文規則' }) });
  const table = section.locator('table.list');
  const header = table.getByRole('columnheader', { name: '動作' });
  await expect(table.locator('tbody tr')).toHaveCount(1);

  const measureActionColumns = async (): Promise<number[]> => {
    const cells = table.locator('tbody tr').first().locator('td.action');
    const boxes = [];
    for (let index = 0; index < (await cells.count()); index++) {
      const box = await cells.nth(index).boundingBox();
      if (box === null) {
        throw new Error('missing action cell');
      }
      boxes.push(box);
    }
    const headerBox = await header.boundingBox();
    if (headerBox === null || boxes.length !== 3) {
      throw new Error('missing catalog action layout');
    }
    const first = boxes[0];
    const last = boxes[2];
    if (first === undefined || last === undefined) {
      throw new Error('missing action column');
    }
    expect(Math.abs(headerBox.x - first.x)).toBeLessThan(1);
    expect(Math.abs(headerBox.x + headerBox.width - (last.x + last.width))).toBeLessThan(1);
    const buttons = table.locator('tbody tr').first().locator('td.action button');
    for (let index = 0; index < boxes.length; index++) {
      const box = boxes[index];
      const button = await buttons.nth(index).boundingBox();
      if (box === undefined || button === null) {
        throw new Error('missing action control');
      }
      expect(Math.abs(box.width - first.width)).toBeLessThan(1);
      expect(button.x).toBeGreaterThanOrEqual(box.x - 1);
      expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(Math.abs(button.x + button.width - (box.x + box.width))).toBeLessThan(2);
    }
    return boxes.map((box) => box.width);
  };

  const initialWidths = await measureActionColumns();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const background = await resolvedBackground(page, '--bd-background');
    const surface = await resolvedBackground(page, '--bd-surface');
    expect(background).not.toBe(surface);
    await expect(header).toHaveCSS('background-color', background);
    await expect(header).not.toHaveCSS('background-color', surface);
  }

  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogRecord({ workId: '102', name: '作品二' }))),
  });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(dialog).toBeHidden();
  await expect(table.locator('tbody tr')).toHaveCount(2);
  const addedWidths = await measureActionColumns();
  for (let index = 0; index < initialWidths.length; index++) {
    expect(Math.abs((addedWidths[index] ?? 0) - (initialWidths[index] ?? 0))).toBeLessThan(1);
  }

  await page.getByRole('button', { name: '刪除 作品二' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '刪除' }).click();
  await expect(dialog).toBeHidden();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  const removedWidths = await measureActionColumns();
  for (let index = 0; index < initialWidths.length; index++) {
    expect(Math.abs((removedWidths[index] ?? 0) - (initialWidths[index] ?? 0))).toBeLessThan(1);
  }

  await page.getByRole('button', { name: '刪除 作品一' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '刪除' }).click();
  await expect(dialog).toBeHidden();
  await expect(table.locator('tbody td.action')).toHaveCount(0);
  const emptyHeaderBox = await header.boundingBox();
  const tableBox = await table.boundingBox();
  if (emptyHeaderBox === null || tableBox === null) {
    throw new Error('missing empty catalog layout');
  }
  const actionWidth = initialWidths.reduce((total, width) => total + width, 0);
  expect(Math.abs(emptyHeaderBox.width - actionWidth)).toBeLessThan(1);
  expect(
    Math.abs(emptyHeaderBox.x + emptyHeaderBox.width - (tableBox.x + tableBox.width)),
  ).toBeLessThan(2);
});

// FR-UI-02, TR-49: the options page shows its loading state while it reads the worker.
test('TestOptionsPage_Loading_Opened_BusyThenReady', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext, { gateWorkerReplies: true });

  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('main p[aria-hidden="true"]')).toHaveText('…');
  await releaseWorkerReplies(page);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false', {
    timeout: 15_000,
  });
  await expect(page.locator('main p[aria-hidden="true"]')).toHaveCount(0);
});

// FR-UI-01, FR-UI-02, FR-STOR-03, TR-49: the initial view is one labelled group, the
// empty catalog list is a status, and the storage figures and range are shown.
test('TestOptionsPage_EmptyState_Opened_ShowsGroupLabelAndStorageStatus', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext);

  await expect(page.getByRole('group', { name: '顯示模式' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '名稱' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '動作' })).toBeVisible();
  const catalogSection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '譯文規則' }) });
  await expect(catalogSection.locator('.scroll')).toHaveCSS('scrollbar-gutter', 'stable');
  const emptyCell = page.getByRole('cell').filter({ hasText: '尚無譯文規則' });
  await expect(emptyCell).toHaveAttribute('colspan', '4');
  await expect(emptyCell.getByText('尚無譯文規則')).toHaveAttribute('role', 'status');
  // The catalog editor is closed until it is opened.
  await expect(page.locator('dialog')).toBeHidden();
  const storage = storageSection(page);
  await expect(storage.getByRole('status')).toContainText('/');
  await expect(storage.getByRole('combobox', { name: '清除範圍' })).toBeVisible();
  await expect(storage.locator('select option:checked')).toHaveText('全部');
});

// NFR-UI-01, TR-49: saved key rows align, and the options content is centered.
test('TestOptionsPage_Layout_AlignedAndCentered', async ({ extensionContext }) => {
  await seedStorage(extensionContext, {
    'key:opencode': 'sk-test-0123456789',
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
    'key:gemini': 'sk-test-9876543210',
    'keyHint:gemini': { version: 1, present: true, last4: '3210' },
  });
  await installProviderMock(extensionContext, { replies: [{ kind: 'translate' }] });
  const page = await openOptions(extensionContext);
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');

  const rows = page.locator('.key-row');
  await expect(rows).toHaveCount(2);
  const hintLefts = await rows
    .locator('code')
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().x));
  expect(hintLefts[0]).toBe(hintLefts[1]);
  const editLefts = await rows
    .getByRole('button', { name: /^編輯/ })
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().x));
  expect(editLefts[0]).toBe(editLefts[1]);
  await rows.nth(1).getByRole('button', { name: '刪除 gemini' }).click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('確定刪除 gemini 的 API 金鑰？');
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click();

  const mainBox = await page.locator('main').boundingBox();
  if (mainBox === null) {
    throw new Error('missing main');
  }
  const layoutWidth = await page.evaluate(() => document.documentElement.clientWidth);
  expect(Math.abs(mainBox.x + mainBox.width / 2 - layoutWidth / 2)).toBeLessThan(2);
  const heading = await page.getByRole('heading', { name: '預設顯示模式' }).boundingBox();
  if (heading === null) {
    throw new Error('missing heading');
  }
  expect(heading.x).toBeGreaterThan(mainBox.x);
  expect(heading.x).toBeLessThan(mainBox.x + mainBox.width / 2);
});

// FR-CAT-06, TR-50: the default style is saved, and the reset restores the shipped style.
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
    .toContain('Translate Japanese web novel prose into');
});

// FR-STOR-01, TR-44, TR-49: a catalog list that cannot be read shows its failure.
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
});

// FR-CAT-06, FR-CAT-08, TR-49: an edited stored catalog opens with its work identity,
// C-18 save and C-53 placeholder.
test('TestCatalogEditor_StoredCatalog_Opened_ShowsWorkIdentityAndSaveLabel', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('kakuyomu / 101')).toBeVisible();
  const save = dialog.getByRole('button', { name: '儲存' });
  const cancel = dialog.getByRole('button', { name: '取消' });
  await expect(save).toBeVisible();
  await expect(save).not.toHaveClass(/danger/);
  await expect(dialog.getByRole('button', { name: '刪除', exact: true })).toBeVisible();
  const saveBox = await save.boundingBox();
  const cancelBox = await cancel.boundingBox();
  if (saveBox === null || cancelBox === null) {
    throw new Error('missing bounding box');
  }
  expect(saveBox.x).toBeLessThan(cancelBox.x);
  const style = dialog.getByLabel('翻譯風格');
  await expect(style).toHaveAttribute('placeholder', '未設定時，將沿用預設翻譯風格。');
  await expect(dialog.getByText('未設定時，將沿用預設翻譯風格。')).toHaveCount(0);

  await style.fill('');
  await expect(style).toHaveAttribute('placeholder', '未設定時，將沿用預設翻譯風格。');
  await style.fill('風格二');
  await expect(dialog.getByText('未設定時，將沿用預設翻譯風格。')).toHaveCount(0);
});

// FR-CAT-08, TR-49: an import that overwrites a stored catalog shows C-58 filled danger.
test('TestCatalogEditor_ImportOverwrite_Opened_ShowsReplaceLabel', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogRecord({ name: '匯入作品' }))),
  });
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  const replace = dialog.getByRole('button', { name: '取代' });
  await expect(replace).toHaveClass(/danger/);
  expect(await replace.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
    await resolvedBackground(page, '--bd-danger'),
  );
  await expect(dialog.getByRole('button', { name: '刪除', exact: true })).toBeVisible();
});

// FR-STOR-04, TR-46: a structurally readable catalog opens for repair, with its
// invalid field marked and its save disabled until it validates.
test('TestCatalogEditor_CorruptStoredCatalog_Opened_ShowsRepairMessage', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ name: '' }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('已損毀');
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'true');
  const save = dialog.getByRole('button', { name: '儲存' });
  await expect(save).toBeDisabled();
  await expect(save).not.toHaveClass(/danger/);
  await expect(dialog.getByRole('button', { name: '刪除', exact: true })).toBeVisible();

  await dialog.getByLabel('名稱').fill('作品二');
  await expect(save).toBeEnabled();
});

// FR-STOR-04, FR-CAT-06, TR-46: leaving empty optional fields clears their marks without typing.
test('TestCatalogEditor_RepairBlankOptionalFields_Blurred_SaveEnabled', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ style: '', notes: '' }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');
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

// FR-CAT-06, FR-STOR-04, TR-46: a blank note does not show C-53 while the style is set.
test('TestCatalogEditor_NonBlankStyleBlankNote_Opened_HidesInheritHint', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ style: '風格一', notes: '' }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');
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

// FR-STOR-04, TR-46: a catalog whose only corrupt field is unmarked metadata still
// shows C-45 with a detail, not empty parentheses.
test('TestCatalogEditor_MetadataOnlyCorrupt_Opened_ShowsDetailWithoutMark', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ updatedAtMs: -1 }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');

  await expect(dialog).toBeVisible();
  const alert = dialog.getByRole('alert');
  await expect(alert).toContainText('已損毀');
  await expect(alert).toContainText('updatedAtMs');
  await expect(alert).not.toContainText('（）');
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'false');
});

// FR-STOR-04, FR-STOR-05, TR-46, TR-52: an untrustworthy catalog is discard-only, the
// rescue export writes it unchanged, and the delete needs its confirmation.
test('TestCatalogEditor_UntrustworthyCatalog_Opened_DiscardOnly', async ({ extensionContext }) => {
  const record = catalogRecord({ workId: '999' });
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': record });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('catalog:kakuyomu:101');
  await expect(dialog.getByRole('alert')).toContainText('無法讀取');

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
  const confirmBox = await confirm.boundingBox();
  const cancelBox = await cancel.boundingBox();
  if (confirmBox === null || cancelBox === null) {
    throw new Error('missing bounding box');
  }
  expect(confirmBox.x).toBeLessThan(cancelBox.x);
  expect(await confirm.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
    await resolvedBackground(page, '--bd-danger'),
  );
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await readStorage(extensionContext))['catalog:kakuyomu:101'])
    .toBeUndefined();
});

// FR-CAT-07, TR-51: a damaged catalog file opens as a draft, marks its invalid fields,
// shows C-57 and enables the save once the draft validates.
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
  const dialog = page.locator('dialog');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('譯文規則已損毀');
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('原文 1')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('譯文 1')).toHaveAttribute('aria-invalid', 'true');
  const save = dialog.getByRole('button', { name: '儲存' });
  await expect(save).toBeDisabled();
  // A disabled control reads as disabled.
  await expect(save).toHaveCSS('cursor', 'not-allowed');
  await expect(save).toHaveCSS('opacity', '0.5');

  await dialog.getByLabel('名稱').fill('作品');
  await dialog.getByLabel('原文 1').fill('勇者');
  await dialog.getByLabel('譯文 1').fill('勇士');
  await expect(save).toBeEnabled();
});

// TR-46, TR-51: a removed term shifts its marks, and the other marks and
// the message stay.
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
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('譯文規則已損毀');
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('譯文 2')).toHaveAttribute('aria-invalid', 'true');

  await dialog.getByRole('button', { name: '刪除 1' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('譯文 1')).toHaveAttribute('aria-invalid', 'true');
});

// TR-51: a catalog file time of 0 survives a save.
test('TestCatalogEditor_EpochZeroTime_Saved_KeptZero', async ({ extensionContext }) => {
  const page = await openOptions(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogRecord({ workId: '105', updatedAtMs: 0 }))),
  });
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(dialog).toBeHidden();
  const stored = (await readStorage(extensionContext))['catalog:kakuyomu:105'] as
    | { updatedAtMs?: number }
    | undefined;
  expect(stored?.updatedAtMs).toBe(0);
});

// NFR-UI-01, TR-49: the editor field labels share the section-header typography
// while input and textarea text stays normal weight.
test('TestCatalogEditor_SectionHeaders_Opened_ShareTypographyWithNormalControls', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '詞彙表' })).toBeVisible();
  const headers = dialog.locator('h3, label.field');
  await expect(headers).toHaveCount(4);
  const styles = await headers.evaluateAll((elements) =>
    elements.map((element) => {
      const style = getComputedStyle(element);
      return { weight: style.fontWeight, size: style.fontSize, margin: style.margin };
    }),
  );
  const base = styles[0];
  if (base === undefined) {
    throw new Error('missing editor header');
  }
  for (const style of styles) {
    expect(style.weight).toBe('600');
    expect(style.size).toBe(base.size);
    expect(style.margin).toBe('0px');
  }
  const controls = await dialog
    .locator('input, textarea')
    .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).fontWeight));
  expect(controls.length).toBeGreaterThan(0);
  for (const weight of controls) {
    expect(weight).toBe('400');
  }
});

// NFR-UI-01, TR-49: the new-term row shares the term list scroll area and
// stays at its bottom while the existing rows scroll.
test('TestCatalogEditor_NewTermRow_Scrolled_StaysInsideScrollBottom', async ({
  extensionContext,
}) => {
  const terms = Array.from({ length: 20 }, (_, index) => [`原文${index + 1}`, `譯文${index + 1}`]);
  await seedStorage(extensionContext, {
    'catalog:kakuyomu:101': catalogRecord({ terms }),
  });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  const scroll = dialog.locator('.scroll');
  const newTerm = dialog.getByLabel('原文', { exact: true });

  const expectAtScrollBottom = async (): Promise<void> => {
    const scrollBox = await scroll.boundingBox();
    const inputBox = await newTerm.boundingBox();
    if (scrollBox === null || inputBox === null) {
      throw new Error('missing scroll box');
    }
    expect(inputBox.y).toBeGreaterThanOrEqual(scrollBox.y - 1);
    expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(scrollBox.y + scrollBox.height + 1);
  };

  await expectAtScrollBottom();
  await scroll.evaluate((element) => {
    element.scrollTop = 200;
  });
  await expectAtScrollBottom();
  await expect(newTerm).toBeVisible();
});

// NFR-UI-01, TR-49: the editor dialog takes the surface tokens in both
// schemes, its term inputs fit the dialog, the new-term row aligns with the
// term grid, and an empty term list shows one head.
test('TestCatalogEditor_Dialog_Opened_UsesSurfaceTokensAndFitsTerms', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogRecord({ workId: '103', terms: [] }))),
  });
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '詞彙表' })).toBeVisible();
  // One sticky column header serves both the term list and the add row inside the scroll area.
  expect(await dialog.locator('.head').count()).toBe(1);
  expect(await dialog.locator('.scroll .head').count()).toBe(1);
  await expect(dialog.locator('.scroll')).toHaveCSS('scrollbar-gutter', 'stable');

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(dialog).toHaveCSS('background-color', await resolvedColour(page, '--bd-surface'));
    await expect(dialog).toHaveCSS('color', await resolvedColour(page, '--bd-text'));
  }

  const sourceHeading = await dialog.locator('.head span').nth(0).boundingBox();
  const targetHeading = await dialog.locator('.head span').nth(1).boundingBox();
  const newSource = dialog.getByLabel('原文', { exact: true });
  const newTarget = dialog.getByLabel('譯文', { exact: true });
  const emptyNewSource = await newSource.boundingBox();
  const emptyNewTarget = await newTarget.boundingBox();
  if (
    sourceHeading === null ||
    targetHeading === null ||
    emptyNewSource === null ||
    emptyNewTarget === null
  ) {
    throw new Error('missing new-term box');
  }
  expect(Math.abs(emptyNewSource.x - sourceHeading.x)).toBeLessThan(1);
  expect(Math.abs(emptyNewSource.width - sourceHeading.width)).toBeLessThan(1);
  expect(Math.abs(emptyNewTarget.x - targetHeading.x)).toBeLessThan(1);
  expect(Math.abs(emptyNewTarget.width - targetHeading.width)).toBeLessThan(1);

  await newSource.fill('長'.repeat(200));
  await newTarget.fill('譯');
  await dialog.getByRole('button', { name: '新增詞彙' }).click();
  expect(await dialog.locator('.head').count()).toBe(1);
  expect(await dialog.locator('.scroll .head').count()).toBe(1);
  const term = dialog.getByLabel('原文 1');
  await term.fill('長'.repeat(200));
  const sourceTerm = await dialog.getByLabel('原文 1').boundingBox();
  const targetTerm = await dialog.getByLabel('譯文 1').boundingBox();
  const filledNewSource = await newSource.boundingBox();
  const filledNewTarget = await newTarget.boundingBox();
  if (
    sourceTerm === null ||
    targetTerm === null ||
    filledNewSource === null ||
    filledNewTarget === null
  ) {
    throw new Error('missing term box');
  }
  expect(Math.abs(sourceHeading.x - sourceTerm.x)).toBeLessThan(1);
  expect(Math.abs(targetHeading.x - targetTerm.x)).toBeLessThan(1);
  expect(Math.abs(filledNewSource.x - sourceTerm.x)).toBeLessThan(1);
  expect(Math.abs(filledNewSource.width - sourceTerm.width)).toBeLessThan(1);
  expect(Math.abs(filledNewTarget.x - targetTerm.x)).toBeLessThan(1);
  expect(Math.abs(filledNewTarget.width - targetTerm.width)).toBeLessThan(1);
  await newSource.fill('二');
  await newTarget.fill('貳');
  await dialog.getByRole('button', { name: '新增詞彙' }).click();
  const rows = dialog.locator('.term-row');
  await expect(rows).toHaveCount(2);
  const firstRow = await rows.nth(0).boundingBox();
  const secondRow = await rows.nth(1).boundingBox();
  if (firstRow === null || secondRow === null) {
    throw new Error('missing term row');
  }
  expect(secondRow.y).toBeGreaterThan(firstRow.y + firstRow.height);
  const dialogBox = await dialog.boundingBox();
  const termBox = await term.boundingBox();
  if (dialogBox === null || termBox === null) {
    throw new Error('missing bounding box');
  }
  expect(termBox.x + termBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width);
});

// FR-CACHE-03, TR-49: the clear confirms first, the cancel clears nothing, and the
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
  await expect(clear).not.toHaveClass(/danger/);
  await clear.click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定清除所選範圍（全部）的翻譯？');
  const confirm = confirmDialog.getByRole('button', { name: '清除翻譯' });
  const cancel = confirmDialog.getByRole('button', { name: '取消' });
  expect(await confirm.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
    await resolvedBackground(page, '--bd-danger'),
  );
  const confirmBox = await confirm.boundingBox();
  const cancelBox = await cancel.boundingBox();
  if (confirmBox === null || cancelBox === null) {
    throw new Error('missing bounding box');
  }
  expect(confirmBox.x).toBeLessThan(cancelBox.x);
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

// FR-UI-02, NFR-UI-01, TR-49: the options storage row keeps the range select
// at its intrinsic width beside the clear control with the shared gap.
test('TestStorageSection_Layout_Opened_OptionsSelectKeepsIntrinsicWidth', async ({
  extensionContext,
}) => {
  const page = await openOptions(extensionContext);
  const storage = storageSection(page);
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
  expect(selectBox.width).toBeLessThan(rowBox.width - gap - clearBox.width - 1);
  expect(clearBox.x + clearBox.width).toBeLessThan(rowBox.x + rowBox.width - 1);
});

// FR-STOR-01, TR-44, TR-49: a rejected clear shows its storage message and keeps the record.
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

// FR-UI-02, TR-49: a rejected settings write shows the page alert.
test('TestOptionsPage_SettingsWriteRejected_Saved_ShowsPageAlert', async ({ extensionContext }) => {
  await failStorage(extensionContext, 'set');
  const page = await openOptions(extensionContext);

  await page.getByRole('button', { name: '僅譯文' }).click();
  await expect(page.getByRole('alert')).toHaveText('無法存取設定，請稍後再試。');
});

// FR-UI-02, TR-21, TR-49: a failed model list shows the provider key-row alert.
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
  const opencodeRow = page.locator('.key-row').filter({ hasText: 'opencode' });
  const modelSection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '預設模型' }) });
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取模型清單，請稍後再試。');
  await expect(modelSection.getByRole('alert')).toHaveCount(0);
});

// FR-ERR-01, TR-21: an invalid key list failure shows C-13 and keeps the selection.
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

// FR-UI-02, TR-24, TR-49: an unreadable key hint shows the key alert.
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
  const opencodeRow = keySection.locator('.key-row').filter({ hasText: 'opencode' });
  await expect(opencodeRow.getByRole('alert')).toContainText('key:opencode');
  await expect(opencodeRow).not.toContainText('未設定');

  // A successful save clears the earlier message.
  await opencodeRow.getByRole('button', { name: '編輯 opencode' }).click();
  await page.getByLabel('API 金鑰 opencode').fill('sk-test-0123456789');
  await keySection.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

// FR-KEY-03: a key delete confirms first, and 編輯 focuses the key field.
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

// FR-KEY-01, FR-KEY-02, FR-KEY-03: the two fixed key rows show order, C-76, disabled
// delete when unset, single-row editing, outside click retention and save validation.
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
  const rows = page.locator('.key-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('span')).toHaveText('opencode');
  await expect(rows.nth(1).locator('span')).toHaveText('gemini');
  await expect(rows.nth(0)).toContainText('••••••••6789');
  await expect(rows.nth(1)).toContainText('未設定');
  await expect(rows.nth(1).getByRole('button', { name: '刪除 gemini' })).toBeDisabled();

  await rows.nth(0).getByRole('button', { name: '編輯 opencode' }).click();
  const input = page.getByLabel('API 金鑰 opencode');
  await expect(input).toHaveValue('');
  await expect(rows.nth(0).getByRole('button', { name: '儲存' })).toBeDisabled();
  await expect(rows.nth(0).getByRole('button', { name: '取消' })).toBeVisible();
  await expect(rows.nth(1).getByRole('button', { name: '編輯 gemini' })).toBeDisabled();
  await expect(rows.nth(1).getByRole('button', { name: '刪除 gemini' })).toBeDisabled();

  await input.fill('abc');
  await expect(rows.nth(0).getByRole('button', { name: '儲存' })).toBeDisabled();
  await input.fill('sk-new-0123456789');
  await expect(rows.nth(0).getByRole('button', { name: '儲存' })).toBeEnabled();

  // Clicking outside keeps the edit row and its draft.
  await page.getByRole('heading', { name: '預設模型' }).click();
  await expect(input).toHaveValue('sk-new-0123456789');
  await expect(rows.nth(0).getByRole('button', { name: '儲存' })).toBeEnabled();

  await rows.nth(0).getByRole('button', { name: '取消' }).click();
  await expect(page.getByLabel('API 金鑰 opencode')).toHaveCount(0);
  await expect(rows.nth(0)).toContainText('••••••••6789');
  expect((await readStorage(extensionContext))['key:opencode']).toBe('sk-test-0123456789');
});

// FR-KEY-03, FR-STOR-01, TR-44: a failed key delete is reported in the API key section.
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
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  const keySection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'API 金鑰' }) });
  const opencodeRow = keySection.locator('.key-row').filter({ hasText: 'opencode' });
  await expect(opencodeRow.getByRole('alert')).toHaveText('無法存取API 金鑰，請稍後再試。');
  await expect(page.locator('main > p.error')).toHaveCount(0);
});

// FR-KEY-01, FR-KEY-05: 未選擇 clears the stored default model.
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
  await expect(popup.getByLabel('模型')).toHaveValue('');
  await expect(popup.getByLabel('模型')).toBeDisabled();
  await expect(popup.getByRole('button', { name: '翻譯此章節' })).toBeDisabled();
  expect(await providerCalls(extensionContext)).toHaveLength(callsBefore.length);
});

// FR-KEY-01, FR-KEY-05, TR-21, TR-49: C-79 refreshes all keyed providers independently,
// shows one provider's failure on its key row, keeps other model groups, and keeps the
// stored default on a list failure.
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
  const opencodeRow = page.locator('.key-row').filter({ hasText: 'opencode' });
  const geminiRow = page.locator('.key-row').filter({ hasText: 'gemini' });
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

// FR-KEY-01, FR-KEY-05, TR-21: a successful changed list that omits an unavailable default
// clears it to C-62 while other valid model groups remain.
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

// FR-KEY-01, FR-KEY-05, TR-21: a successful empty list clears an unavailable default to C-62
// without an error message.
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

// TR-21: one provider's list failure survives another's success,
// and a later successful read clears it.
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
  const opencodeRow = page.locator('.key-row').filter({ hasText: 'opencode' });
  // The go list fails, the zen and gemini lists succeed, and the failure stays on the opencode row.
  await expect(opencodeRow.getByRole('alert')).toContainText('無法存取模型清單');
  await expect(page.getByLabel('預設模型')).toHaveValue('opencode-go/mock-model');

  // Deleting the OpenCode key clears both OpenCode lists; Gemini's later successful read clears the message.
  await opencodeRow.getByRole('button', { name: '刪除 opencode' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

// FR-KEY-01, FR-KEY-03, TR-24: a replaced key is the one the next request uses.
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

// FR-CAT-01..03, TR-49: a new catalog is created through the editor and reopened with its
// values.
test('TestCatalogEditor_NewCatalog_SavedAndReopened_KeepsValues', async ({ extensionContext }) => {
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');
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
  const reopenedDialog = reopened.locator('dialog');
  await expect(reopenedDialog.getByLabel('名稱')).toHaveValue('作品一');
  await expect(reopenedDialog.getByLabel('翻譯風格')).toHaveValue('風格一');
  await expect(reopenedDialog.getByLabel('原文 1')).toHaveValue('勇者');
  await expect(reopenedDialog.getByLabel('譯文 1')).toHaveValue('勇士');
  await expect(reopenedDialog.getByLabel('備註')).toHaveValue('語調冷靜');
});

// FR-CAT-05, TR-46: a moved term keeps its new order after the save and the reopen.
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
  const dialog = page.locator('dialog');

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
  await expect(reopened.locator('dialog').getByLabel('原文 1')).toHaveValue('二');
});

// FR-CAT-01, FR-CAT-08: a stored catalog is renamed and deleted through the editor.
test('TestCatalogEditor_RenamedAndDeleted_Saved_ReplacedAndRemoved', async ({
  extensionContext,
}) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogRecord() });
  const page = await openOptions(extensionContext, '#catalog/kakuyomu/101');
  const dialog = page.locator('dialog');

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
  const reopenedDialog = reopened.locator('dialog');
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

// FR-VIEW-03: the initial view chosen in Options is the view of a new tab.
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

// FR-CACHE-03, TR-47: a time-range clear removes the old record and keeps the new one.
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
