import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';

const fixturePath = fileURLToPath(new URL('./fixtures/kakuyomu-episode.html', import.meta.url));
const episodeUrl = 'https://kakuyomu.jp/works/1/episodes/2';

// FR-SITE-01: the content script runs on a Kakuyomu episode page.
test('TestContentScript_KakuyomuEpisode_Loaded_MountedPanel', async ({ extensionContext }) => {
  const page = await extensionContext.newPage();
  await page.route(episodeUrl, (route) =>
    route.fulfill({ path: fixturePath, contentType: 'text/html' }),
  );
  await page.goto(episodeUrl);
  await expect(page.locator('bunkodeck-panel')).toBeAttached();
  await expect(page.getByText('BunkoDeck')).toBeVisible();
});
