// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import { createPageBuilder } from './fixtures/page.fixture';
import { kakuyomuAdapter } from './kakuyomu';
import { narouAdapter } from './narou';
import { findSiteAdapterEntry } from './registry';

// TR-02, TR-10, TR-103: each supported site URL resolves to its adapter.
test('TestFindSiteAdapterEntry_SupportedURL_Matched_ReturnsAdapter', () => {
  expect(findSiteAdapterEntry('https://kakuyomu.jp/works/1/episodes/2')?.adapter).toBe(
    kakuyomuAdapter,
  );
  expect(findSiteAdapterEntry('https://ncode.syosetu.com/n1234ab/1/')?.adapter).toBe(narouAdapter);
  expect(findSiteAdapterEntry('https://novel18.syosetu.com/n1234ab/')?.adapter).toBe(narouAdapter);
});

// TR-10, TR-103: an unsupported URL matches no adapter.
test('TestFindSiteAdapterEntry_UnsupportedURL_Matched_Null', () => {
  expect(findSiteAdapterEntry('https://example.com/')).toBeNull();
});

// TR-104: both supported entries expose the source-elements reader.
test('TestFindSiteAdapterEntry_SupportedSites_Read_ExposeSourceElementsReader', () => {
  const kakuyomu = createPageBuilder('https://kakuyomu.jp/works/1/episodes/2')(
    '<h1 class="widget-episodeTitle">第一話</h1>',
  );
  expect(
    findSiteAdapterEntry('https://kakuyomu.jp/works/1/episodes/2')
      ?.readSourceElements(kakuyomu, '2')
      .get('2:title')?.textContent,
  ).toBe('第一話');

  const narou = createPageBuilder('https://ncode.syosetu.com/n1234ab/1/')(
    '<h1 class="p-novel__title">第一話</h1>',
  );
  expect(
    findSiteAdapterEntry('https://ncode.syosetu.com/n1234ab/1/')
      ?.readSourceElements(narou, '1')
      .get('1:title')?.textContent,
  ).toBe('第一話');
});
