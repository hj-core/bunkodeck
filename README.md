# BunkoDeck

<p align="center">
  <img src="public/icon-128.png" alt="BunkoDeck icon" width="128">
</p>

[English](README.md) | [繁體中文](README.zh-TW.md)

A Chrome extension that translates Japanese web novels into Traditional Chinese in the page, with
translation rules for each work and your own API key.

BunkoDeck is a Chrome extension for Japanese web-novel readers. It injects translations directly
into episode pages on Kakuyomu and 小説家になろう (Narou), using a BYOK (Bring Your Own Key) design
so you can use your own model and translation rules for a stable, smooth reading experience.

The interface is in Traditional Chinese for Taiwan.

## Chrome Web Store

BunkoDeck is now available in the [Chrome Web Store](https://chromewebstore.google.com/detail/bunkodeck/ofbfkdbcbfhkipkoblphkpbngmepimfa).

## Features

### Why BunkoDeck

- Immersive bilingual reading: translations are injected into the original page with the chapter
  and paragraph structure preserved; switch between Bilingual, Translation only and Original only
  at any time without disrupting the reading layout.
- Consistent terminology across episodes: custom translation rules let you keep proper nouns,
  character names, forms of address and translation style notes for each work, reducing
  inconsistent names or settings.
- Keys and data in your hands: the local-only BYOK design stores API keys, translation progress
  and translation rules in your browser, never on a developer server, and connects directly to
  the provider endpoint you configure.
- Built for long novels: batched processing with context, retries and checkpoint resume make it
  less likely that network fluctuations or long episodes interrupt a run or require translating
  the whole episode again.
- Export for offline keeping: completed episodes can be exported as HTML or Markdown for personal
  organization and collection (for personal reading only).

### Main features

- Supported sites: Kakuyomu, 小説家になろう (Narou), including the 18+ works of 小説家になろう
- Multiple BYOK providers: OpenCode Go, OpenCode Zen, Gemini and Vercel, with models you can switch as
  needed
- Translation rule editor: term pairs and translation style prompts for each work, with JSON
  import and export
- Default translation style: a configurable global translation prompt and tone
- Local storage management: shows storage usage and lets you view and clear stored translations;
  marks a translation stale when the source changes

## Screenshots

![BunkoDeck showing a Japanese episode with Traditional Chinese translations in place](screenshots/Screenshot__in-page.png)

Screenshots use an original demo episode written by the maintainer for this project: 「過労死社畜は剣と魔法の王宮で、なぜか幼き王子の首席家庭教師になった」 (Kakuyomu work ID `11054822670010807298`).

More screenshots are in [`screenshots/`](screenshots/).

## Catalog tip

To build a catalog faster, manually add a few example term pairs, export the catalog as JSON, ask an
external LLM to complete the remaining proper nouns in the file, and import the edited JSON back.
The import validates the file before you can save the catalog. The exported catalog contains your
translation rules and no API key; review it before sending it to an external service.

## Requirements

- Chrome 130 or later.
- Node.js and pnpm for development.

## Getting started

```sh
pnpm install
pnpm dev      # WXT development mode
```

Or build the extension and load it yourself:

```sh
pnpm build    # output in .output/chrome-mv3
pnpm zip      # a distributable archive
```

Open `chrome://extensions`, enable Developer mode, choose "Load unpacked" and select
`.output/chrome-mv3`.

Then open the extension's options page, save an API key for a provider, choose a default model,
open a supported episode and translate it from the popup.

## Speed and cost

From a single off-peak test on 2026-12-27 (OpenCode Zen with `deepseek-v4.1-flash-1214`, during a
limited-time 60% discount; rates at the time of testing per 1 million tokens: USD 0.12 input,
USD 0.48 output, USD 0.0024 cache read):

- Test size: one episode of 6,552 Japanese characters (6 requests, 2 concurrent batches of about
  1,000 characters each).
- Speed: about 90 seconds per 2,000 characters.
- Cost: the provider console reported a total of about USD 0.023 for the episode.

These are rough observations from a single test, not guarantees; actual speed and cost vary by
provider, model, batch size, catalog and prompt length, peak/off-peak rates, retries, and model
pricing over time.

## Development

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Run WXT in development mode |
| `pnpm build` | Build the extension |
| `pnpm zip` | Build and package the extension |
| `pnpm check` | The full gate: Biome, Svelte format, `tsc`, `svelte-check`, unit and e2e tests |
| `pnpm test` | Vitest unit tests |
| `pnpm test:e2e` | Build and run the Playwright extension tests |
| `pnpm notices` | Regenerate `public/THIRD-PARTY-NOTICES.md` |

The stack is Manifest V3 with WXT on Vite, TypeScript in strict mode, Svelte for the popup and the
options page, Zod for runtime schemas, Biome for formatting and linting, Prettier for the Svelte
files, Vitest for unit tests and Playwright for end-to-end tests. Unit tests sit next to their
source; e2e tests are in `e2e/` and use a mock provider - no test calls a real provider.

## Documentation

| Document | Content |
| --- | --- |
| `docs/PRD-001.md` | Product requirements (the highest authority) |
| `docs/TDD-001.md` | Technical design |
| `docs/UI-001.md` | User interface and interaction design |
| `docs/ARCH-001.md` | Architecture overview |
| `docs/CONV-001.md` | Code conventions |
| `docs/IDS.md` | Identifier register |
| `AGENTS.md` | Working agreement for contributors and agents |

## Privacy

- No server, no analytics and no telemetry.
- Novel text leaves the device only in a request to the provider you selected.
- API keys stay on the device and never appear in a log, an export or a translation.
- The extension requests only local storage and access to Kakuyomu, 小説家になろう and the API
  endpoints of the supported providers.

BunkoDeck does not collect or upload your API key to a developer server; translation requests go
directly to the third-party API provider you configured only when you start a translation.

The standalone policy is in [PRIVACY.md](PRIVACY.md).

## Scope

The extension does not support other sites, bulk episode crawling, sharing translations between
users, links to pirated copies, or accounts, payments and a server.

## License

BunkoDeck's source code is public under the PolyForm Noncommercial License 1.0.0; you are welcome
to review the code or open an issue: https://github.com/hj-core/bunkodeck

PolyForm Noncommercial License 1.0.0 - see [LICENSE.md](LICENSE.md).

Required Notice: Copyright (c) 2026 hj-core (https://github.com/hj-core/bunkodeck)

Third-party notices are in [public/THIRD-PARTY-NOTICES.md](public/THIRD-PARTY-NOTICES.md).
