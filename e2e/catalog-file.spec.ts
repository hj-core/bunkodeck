import { readFileSync } from 'node:fs';
import { expect, optionsPage, test } from './fixtures';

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
  await page.getByRole('button', { name: '匯出譯文規則' }).click();
  const download = await downloadStarted;
  expect(download.suggestedFilename()).toBe('catalog-kakuyomu-101.json');
  const path = await download.path();
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(catalogFile);
});
