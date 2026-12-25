import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, optionsPage, test } from './fixtures';
import { seedStorage } from './harness';
import { resolvedBackground } from './tokens';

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

// FR-CAT-07: a catalog file imports, saves and exports on the options page.
test('TestOptionsCatalog_ImportedFile_Saved_Exported', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(catalogFile)),
  });
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input').first()).toHaveValue('作品');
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

// NFR-UI-01: the catalog rows are a list whose controls name their
// catalog, and the file input is hidden behind a focusable C-55 trigger.
test('TestCatalogSection_Rows_Read_ListAndNamedControls', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogFile });
  const page = await optionsPage(extensionContext);
  const list = page.locator('table.list');
  await expect(list.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByText('kakuyomu / 101')).toBeVisible();
  await expect(page.getByRole('button', { name: '編輯 作品' })).toBeVisible();
  await expect(page.getByRole('button', { name: '匯出 作品' })).toBeVisible();

  await page.getByRole('button', { name: '刪除 作品' }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toHaveAccessibleName('確定刪除譯文規則「作品」？');
  await confirmDialog.getByRole('button', { name: '取消' }).click();
  await expect(confirmDialog).toBeHidden();

  // The input is visually hidden but focusable, and the label shows the focus ring.
  const file = page.locator('input[type=file]');
  await expect(file).toHaveCSS('position', 'absolute');
  const box = await file.boundingBox();
  expect(box?.width).toBeLessThanOrEqual(1);
  expect(box?.height).toBeLessThanOrEqual(1);
  await file.focus();
  await expect(file).toBeFocused();
  await expect(page.locator('label.import')).toHaveCSS('outline-style', 'solid');

  // The visible C-55 label opens the file picker.
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('匯入').click();
  await chooser;
});

// NFR-UI-01, TR-49: the row shows the work identity above the catalog name and
// the import label takes the shared button hover and active fills while keeping focus.
test('TestCatalogSection_RowAndImport_Opened_IdentityAndStates', async ({ extensionContext }) => {
  await seedStorage(extensionContext, { 'catalog:kakuyomu:101': catalogFile });
  const page = await optionsPage(extensionContext);
  const row = page.locator('table.list tbody tr').first();
  const parts = row.locator('.identity span');
  await expect(parts).toHaveText(['kakuyomu / 101', '作品']);
  const identityBox = await parts.nth(0).boundingBox();
  const nameBox = await parts.nth(1).boundingBox();
  if (identityBox === null || nameBox === null) {
    throw new Error('missing catalog identity box');
  }
  expect(identityBox.y + identityBox.height).toBeLessThanOrEqual(nameBox.y + 1);
  expect(Math.abs(identityBox.x - nameBox.x)).toBeLessThan(1);

  const label = page.locator('label.import');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const surface = await resolvedBackground(page, '--bd-surface');
    const hover = await resolvedBackground(page, '--bd-background');
    const active = await resolvedBackground(page, '--bd-border');
    await page.mouse.move(0, 0);
    await expect(label).toHaveCSS('background-color', surface);
    await label.hover();
    await expect(label).toHaveCSS('background-color', hover);
    const box = await label.boundingBox();
    if (box === null) {
      throw new Error('missing import label');
    }
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(label).toHaveCSS('background-color', active);
    await page.mouse.move(0, 0);
    await page.mouse.up();
  }
  const file = page.locator('input[type=file]');
  await file.focus();
  await expect(file).toBeFocused();
  await expect(label).toHaveCSS('outline-style', 'solid');
});

// TR-51: there is no term-count cap, so a 1001-term catalog still imports.
test('TestOptionsCatalog_ManyTerms_Imported_AllRows', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  const terms = Array.from({ length: 1001 }, (_, index) => [`原文${index}`, `譯文${index}`]);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...catalogFile, workId: '102', terms })),
  });
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('原文 1001')).toHaveValue('原文1000');
});

// FR-CAT-07, TR-51: an unreadable catalog file shows C-56 and opens no editor.
test('TestOptionsCatalog_UnreadableFile_Imported_ShowsC56', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{ not json'),
  });
  await expect(page.getByRole('alert')).toContainText('無法讀取譯文規則');
  await expect(page.getByRole('alert')).toContainText('file: invalid_json');
  await expect(page.locator('dialog')).toBeHidden();
});

// TR-51: an oversized catalog file is refused before it is read.
test('TestOptionsCatalog_FileOverLimit_Imported_ShowsC56', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  // Playwright caps an inline buffer at 50 MB, below the 64 MiB limit, so the file is on disk.
  const directory = mkdtempSync(join(tmpdir(), 'bunkodeck-'));
  const file = join(directory, 'catalog.json');
  writeFileSync(file, Buffer.alloc(overLimitBytes));
  try {
    await page.locator('input[type=file]').setInputFiles(file);
    await expect(page.getByRole('alert')).toContainText('無法讀取譯文規則');
    await expect(page.getByRole('alert')).toContainText('file: too_large');
    await expect(page.locator('dialog')).toBeHidden();
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});
