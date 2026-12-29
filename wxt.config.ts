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
    description:
      '在網頁中將日文網路小說翻譯成繁體中文，每個作品有專屬的譯文規則，並使用你自己的 API 金鑰。',
    minimum_chrome_version: '130',
    permissions: ['storage'],
    host_permissions: [
      'https://kakuyomu.jp/*',
      'https://ncode.syosetu.com/*',
      'https://novel18.syosetu.com/*',
      'https://opencode.ai/*',
      'https://generativelanguage.googleapis.com/*',
      'https://ai-gateway.vercel.sh/*',
    ],
  },
});
