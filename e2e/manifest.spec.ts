import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';

/** The manifest fields this test reads. */
interface BuiltManifest {
  minimum_chrome_version?: string;
  permissions?: string[];
  host_permissions?: string[];
  optional_permissions?: string[];
  optional_host_permissions?: string[];
  content_security_policy?: { extension_pages?: string };
  action?: { default_popup?: string };
  content_scripts?: Array<{ css?: string[]; js?: string[] }>;
  options_ui?: { open_in_tab?: boolean; page?: string };
}

const manifestPath = fileURLToPath(new URL('../.output/chrome-mv3/manifest.json', import.meta.url));

const supportedHosts = [
  'https://kakuyomu.jp/*',
  'https://ncode.syosetu.com/*',
  'https://novel18.syosetu.com/*',
  'https://opencode.ai/*',
  'https://generativelanguage.googleapis.com/*',
];

// TR-01, TDD-001 §1: the built manifest declares its supported Chrome floor.
test('TestManifest_MinimumChromeVersion_Declared_Chrome130', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  expect(manifest.minimum_chrome_version).toBe('130');
});

// UI-10: the toolbar action declares the popup it opens.
test('TestManifest_Action_Declared_OpensPopup', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  expect(manifest.action?.default_popup).toBe('popup.html');
});

// NFR-PERM-01, TR-33: the built manifest requests only storage and the supported hosts.
test('TestManifest_Built_Permissions_OnlyStorageAndSupportedHosts', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  expect(manifest.permissions).toEqual(['storage']);
  expect([...(manifest.host_permissions ?? [])].sort()).toEqual([...supportedHosts].sort());
  expect(manifest.optional_permissions ?? []).toEqual([]);
  expect(manifest.optional_host_permissions ?? []).toEqual([]);
});

// NFR-PERM-01, TR-33: no broad host access and no tab, scripting or cookie permission.
test('TestManifest_Permissions_Excluded_BroadAccessAbsent', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  for (const permission of ['tabs', 'activeTab', 'scripting', 'webRequest', 'cookies']) {
    expect(manifest.permissions ?? []).not.toContain(permission);
  }
  for (const host of ['<all_urls>', 'http://*/*', 'https://*/*', '*://*/*']) {
    expect(manifest.host_permissions ?? []).not.toContain(host);
  }
});

// TR-49: the options page opens as a full tab.
test('TestManifest_OptionsUI_Declared_OpenInTab', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  expect(manifest.options_ui?.open_in_tab).toBe(true);
});

// TR-48: the in-page rules ship as content-script CSS in the manifest.
test('TestManifest_ContentScripts_Declared_BundledCSS', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  const css = (manifest.content_scripts ?? []).flatMap((entry) => entry.css ?? []);
  expect(css).toContain('content-scripts/content.css');
});

// TR-04, TR-34: every built script is local and the CSP allows no remote or evaluated code.
test('TestManifest_Built_CSP_NoRemoteCode', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  const csp =
    manifest.content_security_policy?.extension_pages ?? "script-src 'self'; object-src 'self'";
  expect(csp).not.toMatch(/unsafe-eval|unsafe-inline|https?:|wss?:/);

  for (const name of ['popup.html', 'options.html']) {
    const html = await readFile(
      fileURLToPath(new URL(`../.output/chrome-mv3/${name}`, import.meta.url)),
      'utf8',
    );
    const sources = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(
      (match) => match[1] ?? '',
    );
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source).not.toMatch(/^(https?:|data:|blob:|\/\/)/);
    }
  }

  const output = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url));
  const bundle = (
    await Promise.all(
      readdirSync(output, { recursive: true })
        .filter((file) => String(file).endsWith('.js'))
        .map((file) => readFile(`${output}/${String(file)}`, 'utf8')),
    )
  ).join('\n');
  expect(bundle).not.toMatch(/\bimportScripts\(/);
  expect(bundle).not.toMatch(/\bnew Function\(/);
  expect(bundle).not.toMatch(/\beval\(/);
  expect(bundle).not.toMatch(/import\(\s*["']https?:/);
});
