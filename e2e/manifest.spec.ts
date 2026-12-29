import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';

/** The manifest fields this test reads. */
interface BuiltManifest {
  version?: string;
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
const packagePath = fileURLToPath(new URL('../package.json', import.meta.url));

const supportedHosts = [
  'https://kakuyomu.jp/*',
  'https://ncode.syosetu.com/*',
  'https://novel18.syosetu.com/*',
  'https://opencode.ai/*',
  'https://generativelanguage.googleapis.com/*',
  'https://ai-gateway.vercel.sh/*',
];

/** The pinned unreachable Zod JIT fallback: the empty-string eval probe. */
const ZOD_EVAL_PROBE = /try\{return Function\(``\),!0\}catch\{return!1\}/g;

/** The pinned unreachable Zod JIT fallback: the generated-code compiler factory. */
const ZOD_COMPILER_FACTORY =
  /compile\(\)\{let ([A-Za-z_$][\w$]*)=Function,[A-Za-z_$][\w$]*=this\?\.content\?\?\[``\];return new \1\(/g;

// TR-01, TDD-001 §1: the built manifest carries the package version.
test('TestManifest_Version_Declared_MatchesPackageVersion', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuiltManifest;
  const pkg = JSON.parse(await readFile(packagePath, 'utf8')) as { version?: string };
  expect(manifest.version).toBe(pkg.version);
});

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
  const scripts = await Promise.all(
    readdirSync(output, { recursive: true })
      .filter((file) => String(file).endsWith('.js'))
      .map(async (file) => {
        const path = String(file);
        return { path, text: await readFile(`${output}/${path}`, 'utf8') };
      }),
  );
  const zodBundles: string[] = [];
  for (const { path, text } of scripts) {
    expect(text).not.toMatch(/\bimportScripts\(/);
    expect(text).not.toMatch(/\bnew Function\(/);
    expect(text).not.toMatch(/\beval\(/);
    expect(text).not.toMatch(/import\(\s*["']https?:/);

    const zodBundle = text.includes('__zod_globalConfig');
    if (zodBundle) {
      zodBundles.push(path);
      expect({ path, jitless: text.includes('jitless:!0') }).toEqual({ path, jitless: true });
    }
    const pinned = {
      probe: [...text.matchAll(ZOD_EVAL_PROBE)].length,
      factory: [...text.matchAll(ZOD_COMPILER_FACTORY)].length,
    };
    expect({ path, ...pinned }).toEqual({
      path,
      probe: zodBundle ? 1 : 0,
      factory: zodBundle ? 1 : 0,
    });
    const rest = text.replace(ZOD_EVAL_PROBE, '').replace(ZOD_COMPILER_FACTORY, '');
    expect(rest).not.toMatch(/\bFunction\s*\(/);
    expect(rest).not.toMatch(/(?:=|,|\(|\[|:|!|&|\||\?|return)\s*Function\b/);
    expect(rest).not.toMatch(/\b(?:globalThis|self|window)\.Function\b/);
    expect(rest).not.toMatch(/\bnew\s+Function\b/);
  }
  expect(zodBundles.length).toBeGreaterThan(0);
});

// TR-24, TR-67, NFR-PRIV-02: the built content script carries no key-storage code; the key-hint watch key stays.
test('TestContentScriptBundle_Built_Scanned_NoKeyStorageCode', async () => {
  const content = await readFile(
    fileURLToPath(new URL('../.output/chrome-mv3/content-scripts/content.js', import.meta.url)),
    'utf8',
  );
  expect(content).not.toContain('deriveKeyHint');
  expect(content).not.toContain('writeKey');
  expect(content).not.toContain('readApiKey');
  expect(content).not.toContain('apiKeyRecordKey');
  expect(content).not.toContain('createSettingsStore');
  expect(content).not.toContain('API_KEY_MIN_LENGTH');
  expect(content).not.toContain('key:${');
  expect(content).toContain('keyHint:${');
});
