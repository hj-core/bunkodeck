// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import type { Episode, StoredTranslation } from '@/domain/types';
import type { Reply, Request } from '@/messaging/protocol';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { memoryArea } from '@/storage/memory-area.fixture';
import { createSettingsStore } from '@/storage/settings';
import type { Panel } from './panel';
import { createSession, type SessionStores } from './session';

const model = { provider: 'opencode-go' as const, model: 'm1' };

const episode: Episode = {
  workId: '101',
  episodeId: '202',
  title: '第一話',
  paragraphs: [{ id: '202:0', parts: [{ kind: 'text', text: '一段落目。' }] }],
};

const stored: StoredTranslation = {
  version: 2,
  workId: '101',
  episodeId: '202',
  sourceFingerprint: 'a1b2c3d4e5f60718',
  paragraphs: [{ id: '202:0', text: '旧訳' }],
  translatedBy: model,
  updatedAtMs: 1,
};

/** The stores over one memory area. */
function stores(area = memoryArea()): SessionStores {
  return {
    settings: createSettingsStore(area),
    catalogs: createCatalogStore(area),
    episodes: createEpisodeStore(area),
  };
}

/** A panel that records what it shows. */
function fakePanel(): Panel & {
  shown: string[];
  stale: string[];
  views: string[];
  errors: string[];
} {
  const shown: string[] = [];
  const stale: string[] = [];
  const views: string[] = [];
  const errors: string[] = [];
  return {
    shown,
    stale,
    views,
    errors,
    element: document.createElement('section'),
    setView(view) {
      views.push(view);
    },
    showKeyPrompt() {
      views.push('key');
    },
    showParagraph(value) {
      shown.push(value.id);
    },
    showProgress() {},
    showRefused() {},
    showStale(record) {
      stale.push(record.episodeId);
    },
    showError(code) {
      errors.push(code);
    },
  };
}

/** Lets a started run reach its next await. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// TR-38: with no key, Translate shows C-27 and opens the options page, with no batch.
test('TestSessionTranslate_NoKey_Prompted_OpensOptions', async () => {
  const sent: Request[] = [];
  const session = createSession({
    episode,
    stores: stores(),
    initialView: 'bilingual',
    send: (request) => {
      sent.push(request);
      return Promise.resolve({ type: 'ack' });
    },
  });
  const panel = fakePanel();
  session.attach(panel);
  session.actions.translate();
  await flush();
  expect(panel.views).toEqual(['key']);
  expect(sent).toEqual([{ type: 'openOptions' }]);
});

// FR-TRANS-01: with a key, Translate runs the episode and injects its paragraph.
test('TestSessionTranslate_KeySaved_Runs_ShowsParagraph', async () => {
  const area = memoryArea();
  const sessionStores = stores(area);
  await sessionStores.settings.write({ version: 1, activeModel: model, view: 'bilingual' });
  await sessionStores.settings.writeKey('opencode-go', 'sk-secret-1234');
  const sent: Request[] = [];
  const session = createSession({
    episode,
    stores: sessionStores,
    initialView: 'bilingual',
    send: (request) => {
      sent.push(request);
      return Promise.resolve(
        request.type === 'translateBatch'
          ? {
              type: 'batch',
              requestId: request.requestId,
              translations: [{ id: '202:0', text: '訳' }],
            }
          : { type: 'ack' },
      );
    },
  });
  const panel = fakePanel();
  session.attach(panel);
  session.actions.translate();
  await flush();
  expect(panel.shown).toEqual(['202:0']);
  expect(sent.map((request) => request.type)).toContain('translateBatch');
});

// TR-43: a second Translate while one runs is ignored.
test('TestSessionTranslate_SecondClick_Ignored_OneBatch', async () => {
  const area = memoryArea();
  const sessionStores = stores(area);
  await sessionStores.settings.write({ version: 1, activeModel: model, view: 'bilingual' });
  await sessionStores.settings.writeKey('opencode-go', 'sk-secret-1234');
  const sent: Request[] = [];
  let complete: (reply: Reply) => void = () => {};
  const pending = new Promise<Reply>((resolve) => {
    complete = resolve;
  });
  const session = createSession({
    episode,
    stores: sessionStores,
    initialView: 'bilingual',
    send: (request) => {
      sent.push(request);
      return request.type === 'translateBatch' ? pending : Promise.resolve({ type: 'ack' });
    },
  });
  session.attach(fakePanel());
  session.actions.translate();
  session.actions.translate();
  await flush();
  expect(sent.filter((request) => request.type === 'translateBatch')).toHaveLength(1);
  complete({ type: 'batch', requestId: '202:0', translations: [] });
  await flush();
});

// FR-CACHE-04: Keep suppresses the stale hint for the session.
test('TestSessionKeep_AfterKeep_StaleShown_Suppressed', () => {
  const session = createSession({
    episode,
    stores: stores(),
    initialView: 'bilingual',
    send: () => Promise.resolve({ type: 'ack' }),
  });
  const panel = fakePanel();
  const view = session.attach(panel);
  view.showStale(stored);
  session.actions.keep();
  view.showStale(stored);
  expect(panel.stale).toEqual(['202']);
});

// FR-VIEW-01: a view change applies to the panel for this tab only.
test('TestSessionSetView_Original_Applied_PerTab', async () => {
  const area = memoryArea();
  const sessionStores = stores(area);
  const session = createSession({
    episode,
    stores: sessionStores,
    initialView: 'bilingual',
    send: () => Promise.resolve({ type: 'ack' }),
  });
  const panel = fakePanel();
  session.attach(panel);
  session.actions.setView('original');
  await flush();
  expect(panel.views).toEqual(['original']);
  await expect(sessionStores.settings.read()).resolves.toBeNull();
});

// FR-ERR-01: a failed run shows C-12.
test('TestSessionTranslate_SendRejects_Shown_Error', async () => {
  const area = memoryArea();
  const sessionStores = stores(area);
  await sessionStores.settings.write({ version: 1, activeModel: model, view: 'bilingual' });
  await sessionStores.settings.writeKey('opencode-go', 'sk-secret-1234');
  const session = createSession({
    episode,
    stores: sessionStores,
    initialView: 'bilingual',
    send: () => Promise.reject(new Error('boom')),
  });
  const panel = fakePanel();
  session.attach(panel);
  session.actions.translate();
  await flush();
  expect(panel.errors).toEqual(['provider']);
});

// FR-ERR-01: a failed options open is reported.
test('TestSessionTranslate_NoKeySendRejects_Shown_Error', async () => {
  const session = createSession({
    episode,
    stores: stores(),
    initialView: 'bilingual',
    send: () => Promise.reject(new Error('boom')),
  });
  const panel = fakePanel();
  session.attach(panel);
  session.actions.translate();
  await flush();
  expect(panel.errors).toEqual(['provider']);
});
