import type { BrowserContext } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  installProviderMock,
  kakuyomuEpisodeHtml,
  openEpisode,
  openPopup,
  providerCalls,
  releaseProviderGate,
  seedStorage,
  sendToTab,
  tabIdOf,
  waitForGateAcquired,
  waitForProviderCalls,
} from './harness';

const kakuyomuUrl = 'https://kakuyomu.jp/works/1/episodes/2';
const apiKey = 'sk-test-0123456789';
/** 200 short paragraphs, split into several batches. */
const paragraphs = Array.from({ length: 200 }, (_, index) => `段落${index}：${'あ'.repeat(15)}`);

/** Seeds a key and a model. */
async function seedKeyAndModel(context: BrowserContext): Promise<void> {
  await seedStorage(context, {
    settings: {
      version: 2,
      view: 'bilingual',
      activeModel: { provider: 'opencode-go', model: 'mock-model' },
      defaultStyle: null,
    },
    'key:opencode': apiKey,
    'keyHint:opencode': { version: 1, present: true, last4: '6789' },
  });
}

// NFR-PERF-01, TR-08, TR-13, TR-40, TR-43, TR-107, UI-07; C-04: on a 200-paragraph episode,
// a scroll and a view switch stay responsive while batches arrive.
test('TestRunEpisode_LongEpisode_Run_ResponsiveUnderBudget', async ({ extensionContext }) => {
  await seedKeyAndModel(extensionContext);
  await installProviderMock(extensionContext, {
    replies: [{ kind: 'translate' }],
    gate: true,
  });
  const page = await openEpisode(extensionContext, {
    url: kakuyomuUrl,
    html: kakuyomuEpisodeHtml(paragraphs),
  });
  const tabId = await tabIdOf(extensionContext, kakuyomuUrl);
  await sendToTab(extensionContext, tabId, { type: 'startRun' });
  await waitForProviderCalls(extensionContext, 1);
  await releaseProviderGate(extensionContext);
  await waitForGateAcquired(extensionContext, 1);
  await expect(page.locator('.bunkodeck-translation').first()).toBeVisible();

  /** Whether the run is still in flight. */
  const isRunning = async (): Promise<boolean> => {
    const state = (await sendToTab(extensionContext, tabId, { type: 'readSessionState' })) as {
      state: { phase: string };
    };
    return state.state.phase === 'running';
  };

  // The view switch: the popup's setView round trip, which covers the content DOM update.
  expect(await isRunning()).toBe(true);
  const popup = await openPopup(extensionContext, { target: page });
  await popup.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: {
        tabs: { sendMessage(tabId: number, message: { type?: string }): Promise<unknown> };
      };
    };
    const tabs = chrome.tabs;
    const original = tabs.sendMessage.bind(tabs);
    const timing = { switchMs: null as number | null };
    (globalThis as unknown as { __timing: typeof timing }).__timing = timing;
    tabs.sendMessage = async (tabId, message) => {
      const start = performance.now();
      const reply = await original(tabId, message);
      if (message.type === 'setView') {
        timing.switchMs = performance.now() - start;
      }
      return reply;
    };
  });
  await popup.getByRole('button', { name: '僅譯文' }).click();
  await expect
    .poll(
      async () =>
        await popup.evaluate(
          () =>
            (globalThis as unknown as { __timing: { switchMs: number | null } }).__timing.switchMs,
        ),
    )
    .not.toBeNull();
  const switchMs = await popup.evaluate(
    () => (globalThis as unknown as { __timing: { switchMs: number | null } }).__timing.switchMs,
  );
  expect(switchMs ?? Number.POSITIVE_INFINITY).toBeLessThan(100);
  await expect(page.locator('.bunkodeck')).toHaveAttribute('data-view', 'translation');

  // The scroll: the longest animation-frame gap while the remaining batches arrive.
  const countBefore = await page.locator('.bunkodeck-translation').count();
  expect(await isRunning()).toBe(true);
  const measurement = page.evaluate(async () => {
    const gaps: number[] = [];
    let last = performance.now();
    const deadline = performance.now() + 1200;
    await new Promise<void>((resolve) => {
      const tick = (now: number): void => {
        gaps.push(now - last);
        last = now;
        window.scrollBy(0, 40);
        if (now < deadline) {
          requestAnimationFrame(tick);
        } else {
          resolve();
        }
      };
      requestAnimationFrame(tick);
    });
    return Math.max(...gaps);
  });
  // Let the remaining batches through while the window measures.
  await releaseProviderGate(extensionContext, 1000);
  const longestGapMs = await measurement;
  expect(longestGapMs).toBeLessThan(100);
  // A batch was injected during the measured window.
  expect(await page.locator('.bunkodeck-translation').count()).toBeGreaterThan(countBefore);

  await expect(page.locator('.bunkodeck-translation')).toHaveCount(201);
  const translationCalls = (await providerCalls(extensionContext)).filter((call) =>
    call.url.endsWith('/chat/completions'),
  );
  expect(translationCalls.length).toBeGreaterThan(1);
});
