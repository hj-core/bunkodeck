import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** The catalog file the test imports. */
const file = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  name: '作品',
  style: null,
  terms: [['勇者', '勇者']],
  notes: null,
  updatedAtMs: 1,
};

/** Opens the options page of the loaded extension. */
async function optionsPage(context: BrowserContext): Promise<Page> {
  const worker = context.serviceWorkers()[0];
  if (worker === undefined) {
    throw new Error('Missing service worker');
  }
  const url = new URL(worker.url());
  const page = await context.newPage();
  await page.goto(`${url.protocol}//${url.host}/options.html`);
  return page;
}

// FR-CAT-07: a catalog file imports, saves and exports on the options page.
test('TestOptionsCatalog_ImportedFile_Saved_Exported', async ({ extensionContext }) => {
  const page = await optionsPage(extensionContext);
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalog.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input').first()).toHaveValue('作品');
  await dialog.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('作品')).toBeVisible();
  const downloadStarted = page.waitForEvent('download');
  await page.getByRole('button', { name: '匯出譯文規則' }).click();
  const download = await downloadStarted;
  expect(download.suggestedFilename()).toBe('catalog-kakuyomu-101.json');
  const path = await download.path();
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(file);
});
