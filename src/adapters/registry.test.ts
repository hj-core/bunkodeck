import { expect, test } from 'vitest';
import { kakuyomuAdapter } from './kakuyomu';
import { narouAdapter } from './narou';
import { findSiteAdapterEntry } from './registry';

// TR-02, TR-10: each supported site URL resolves to its adapter.
test('TestFindSiteAdapterEntry_SupportedURL_Matched_ReturnsAdapter', () => {
  expect(findSiteAdapterEntry('https://kakuyomu.jp/works/1/episodes/2')?.adapter).toBe(
    kakuyomuAdapter,
  );
  expect(findSiteAdapterEntry('https://ncode.syosetu.com/n1234ab/1/')?.adapter).toBe(narouAdapter);
  expect(findSiteAdapterEntry('https://novel18.syosetu.com/n1234ab/')?.adapter).toBe(narouAdapter);
});

// TR-10: an unsupported URL matches no adapter.
test('TestFindSiteAdapterEntry_UnsupportedURL_Matched_Null', () => {
  expect(findSiteAdapterEntry('https://example.com/')).toBeNull();
});
