import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  svelte: {
    vite: {
      compilerOptions: { runes: true },
    },
  },
  manifest: {
    name: 'BunkoDeck',
    minimum_chrome_version: '130',
    permissions: ['storage'],
    host_permissions: [
      'https://kakuyomu.jp/*',
      'https://ncode.syosetu.com/*',
      'https://novel18.syosetu.com/*',
      'https://opencode.ai/*',
      'https://generativelanguage.googleapis.com/*',
      'https://api.openai.com/*',
      'https://api.anthropic.com/*',
    ],
  },
});
