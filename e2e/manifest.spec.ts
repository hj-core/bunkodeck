import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

/** The manifest fields this test reads. */
interface BuiltManifest {
  permissions?: string[];
  host_permissions?: string[];
  optional_permissions?: string[];
  optional_host_permissions?: string[];
}

const manifestPath = fileURLToPath(new URL('../.output/chrome-mv3/manifest.json', import.meta.url));

const supportedHosts = [
  'https://kakuyomu.jp/*',
  'https://ncode.syosetu.com/*',
  'https://novel18.syosetu.com/*',
  'https://opencode.ai/*',
  'https://generativelanguage.googleapis.com/*',
];

// NFR-PERM-01, TR-33: the built manifest requests only storage and the supported hosts.
test('TestManifest_Built_Permissions_OnlyStorageAndSupportedHosts', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  expect(manifest.permissions).toEqual(['storage']);
  expect([...(manifest.host_permissions ?? [])].sort()).toEqual([...supportedHosts].sort());
  expect(manifest.optional_permissions ?? []).toEqual([]);
  expect(manifest.optional_host_permissions ?? []).toEqual([]);
});
