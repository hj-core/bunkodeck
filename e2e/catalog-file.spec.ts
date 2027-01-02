import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, optionsPage, test } from './fixtures';
import { seedStorage } from './harness';

/** The catalog file the test imports. */
const catalogFile = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  name: '作品',
  style: null,
  terms: [['勇者', '勇者']],
  notes: null,
  updatedAtMs: 1,
};

/** One byte past the 64 MiB import limit (TR-51). */
const overLimitBytes = 64 * 1024 * 1024 + 1;

// FR-CAT-07, FR-CAT-10, TR-51, TR-86; C-18, C-54, C-59: a catalog file imports, saves and exports on the options page.
test('TestOptionsCatalog_ImportedFile_Saved_Exported', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogFile)),
  });
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('名稱')).toHaveValue('作品');
  // C-18: the save control of a new catalog.
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('作品')).toBeVisible();
  const downloadStarted = page.waitForEvent('download');
  // C-54: the export control of a catalog row.
  await page.getByRole('button', { name: '匯出' }).click();
  const download = await downloadStarted;
  expect(download.suggestedFilename()).toBe('catalog-kakuyomu-101.json');
  const path = await download.path();
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(catalogFile);
});

// FR-UI-01, FR-UI-04, TR-49, UI-27, UI-28, UI-44;
// C-19, C-20, C-40, C-54, C-55, C-71: catalog rows name their controls, the delete
// confirms, and the focusable C-55 trigger opens the file picker.
test('TestCatalogSection_Rows_Read_ListAndNamedControls', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogFile });
  const page = await optionsPage(extensionContext);
  const list = page.getByRole('table');
  await expect(list.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByText('kakuyomu / 101')).toBeVisible();
  await expect(page.getByRole('button', { name: '編輯 作品' })).toBeVisible();
  await expect(page.getByRole('button', { name: '匯出 作品' })).toBeVisible();

  await page.getByRole('button', { name: '刪除 作品' }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定刪除譯文規則「作品」？');
  await confirmDialog.getByRole('button', { name: '取消' }).click();
  await expect(confirmDialog).toBeHidden();
  await expect(page.getByText('作品', { exact: true })).toBeVisible();

  // The input is focusable and the visible C-55 label opens the file picker.
  const file = page.locator('input[type=file]');
  await file.focus();
  await expect(file).toBeFocused();
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('匯入').click();
  await chooser;
});

// FR-CAT-02, FR-CAT-10, TR-51, TR-81, TR-86; C-60: there is no term-count cap, so a 1001-term catalog still imports.
test('TestOptionsCatalog_ManyTerms_Imported_AllRows', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  const terms = Array.from({ length: 1001 }, (_, index) => [`原文${index}`, `譯文${index}`]);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...catalogFile, workId: '102', terms })),
  });
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('原文 1001')).toHaveValue('原文1000');
});

// FR-CAT-11, TR-51, TR-81, TR-85, UI-44; C-56: an unreadable catalog file shows C-56 and opens no editor.
test('TestOptionsCatalog_UnreadableFile_Imported_ShowsC56', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{ not json'),
  });
  await expect(page.getByRole('alert')).toHaveText('無法讀取譯文規則（file: invalid_json）。');
  await expect(page.locator('dialog[open]')).toBeHidden();
});

// FR-CAT-11, TR-51, UI-44; C-56: an oversized catalog file is refused before it is read.
test('TestOptionsCatalog_FileOverLimit_Imported_ShowsC56', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  // Playwright caps an inline buffer at 50 MB, below the 64 MiB limit, so the file is on disk.
  const directory = mkdtempSync(join(tmpdir(), 'bunkodeck-'));
  const file = join(directory, 'catalog.json');
  writeFileSync(file, Buffer.alloc(overLimitBytes));
  try {
    await page.locator('input[type=file]').setInputFiles(file);
    await expect(page.getByRole('alert')).toHaveText('無法讀取譯文規則（file: too_large）。');
    await expect(page.locator('dialog[open]')).toBeHidden();
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});
