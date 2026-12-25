import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';

const kakuyomuFixture = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const narouFixture = fileURLToPath(new URL('./fixtures/narou-episode.html', import.meta.url));
const narouUrl = 'https://ncode.syosetu.com/n1234ab/1/';

// FR-SITE-01, TR-02: the content script runs on a Kakuyomu episode page.
test('TestContentScript_KakuyomuEpisode_Loaded_MountedPanel', async ({ extensionContext }) => {
  const page = await extensionContext.newPage();
  await page.route(kakuyomuUrl, (route) =>
    route.fulfill({ path: kakuyomuFixture, contentType: 'text/html' }),
  );
  await page.goto(kakuyomuUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();
});

// FR-SITE-01, TR-02: the content script runs on a 小説家になろう episode page.
test('TestContentScript_NarouEpisode_Loaded_MountedPanel', async ({ extensionContext }) => {
  const page = await extensionContext.newPage();
  await page.route(narouUrl, (route) =>
    route.fulfill({ path: narouFixture, contentType: 'text/html' }),
  );
  await page.goto(narouUrl);
  await expect(page.locator('.bunkodeck')).toBeAttached();
});
