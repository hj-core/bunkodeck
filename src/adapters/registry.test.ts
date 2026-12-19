import { expect, test } from 'vitest';
import { kakuyomuAdapter } from './kakuyomu';
import { narouAdapter } from './narou';
import { findSiteAdapter } from './registry';

// TR-02, TR-10: each supported site URL resolves to its adapter.
test('TestFindSiteAdapter_SupportedUrl_Matched_ReturnsAdapter', () => {
  expect(findSiteAdapter('https://kakuyomu.jp/works/1/episodes/2')?.adapter).toBe(kakuyomuAdapter);
  expect(findSiteAdapter('https://ncode.syosetu.com/n1234ab/1/')?.adapter).toBe(narouAdapter);
  expect(findSiteAdapter('https://novel18.syosetu.com/n1234ab/')?.adapter).toBe(narouAdapter);
});

// TR-10: an unsupported URL matches no adapter.
test('TestFindSiteAdapter_UnsupportedUrl_Matched_Null', () => {
  expect(findSiteAdapter('https://example.com/')).toBeNull();
});
