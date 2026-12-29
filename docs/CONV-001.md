# CONV-001: Code conventions

| Field | Value |
| --- | --- |
| Document ID | CONV-001 |
| Title | Code conventions |
| Version | 1.15 |
| Status | Final |
| Authority | None — guidance |
| Related | PRD-001, TDD-001, UI-001, ARCH-001 |
| Last Updated | 2026-12-29 |

This document records the tooling, style, naming and test conventions of the extension. It is guidance, not a product document; PRD-001 and TDD-001 win on behaviour and mechanism.

## 1. Stack

The binding stack record is in TDD-001 §1. The toolchain is in §7.

## 2. Style baseline

The project follows the [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html) for TypeScript. This document records the deviations; where the guide and this document disagree, this document wins.

- Use named exports in `.ts` modules. Do not use default exports. Exception: a WXT entrypoint or a tool configuration file uses the default export its tool requires (`export default defineBackground(...)`, `export default defineContentScript(...)`, `wxt.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `prettier.config.mjs`).
- Use `const` by default and `let` when a variable is reassigned. Never use `var`. Declare one variable per declaration.
- Use `import type` for a type-only import, and `export type` for a type-only re-export.
- Use `unknown` instead of `any`. An `any` carries a comment that states why the type is unknown.
- Give every exported function an explicit return type.
- Write JSDoc for exported symbols. Tests and `.svelte` markup need none.
- Use single quotes.
- Prefer interfaces for object shapes and `type` for unions and aliases.
- Do not use `namespace`, `require`, the `Array()` constructor or the `Object()` constructor.
- Do not use `#private` fields. Use the `private` modifier.
- Do not use `@ts-ignore`. Use `@ts-expect-error` with a comment that states the expected error.
- Do not use `eval`, the `Function` constructor or `with`. Manifest V3 also forbids remote code.
- Mark a property that is never reassigned after construction as `readonly`.
- Do not export a mutable binding with `export let`.
- In a cohesive module, a function follows the type it consumes.

## 3. Formatting and linting

- Biome formats and lints TypeScript, JavaScript modules, JSON, CSS and HTML: `pnpm biome check .`, `pnpm biome format --write .`, `pnpm biome lint .`. Its configuration is `biome.json`.
- The format is 2-space indentation, single quotes, semicolons, trailing commas and a 100-column line width.
- Biome is the only linter. ESLint is not added.
- Biome does not format `.svelte` files. Prettier with `prettier-plugin-svelte` formats them: `pnpm format:svelte`, checked by `pnpm check:svelte`.
- A suppression (`// biome-ignore`) carries its reason on the same line.

## 4. Naming

- Identifiers follow the guide: `lowerCamelCase` for variables and functions, `UpperCamelCase` for types and classes, `CONSTANT_CASE` for module constants.
- File names are kebab-case, except the WXT entrypoints, which keep the framework's names: `entrypoints/background.ts`, `entrypoints/content.ts`, `entrypoints/popup/`.
- A Svelte component file is `UpperCamelCase.svelte`, named after its component (`CatalogEditor.svelte`).
- A Zod schema is `<Name>Schema`; its type is `<Name>`.
- A provider adapter lives at `providers/<provider>.ts`.

## 5. Svelte

- A `.svelte` file holds one component. Its `<script lang="ts">` follows §2.
- A component declares its props with a typed interface. A prop never has type `any`.
- A component renders and forwards events. The translation pipeline stays in `.ts` modules.
- Use runes (`$state`, `$derived`, `$props`, `$effect`) in new and changed components. Do not mix the runes API with legacy stores.
- An interactive element is a `button`, `input`, `select` or `textarea` with a label. A clickable `div` is not an interactive element.

## 6. Tests

- The gate is `pnpm biome check .`, `pnpm check:svelte`, `pnpm exec tsc --noEmit --runExternalCode`, `pnpm exec svelte-check --tsconfig ./tsconfig.json`, `pnpm test` and `pnpm test:e2e`. The `check` package script runs the same commands.
- `pnpm test` runs the Vitest unit suite. `pnpm test:e2e` runs the Playwright extension suite.
- A unit test is next to its source as `<module>.test.ts`. An end-to-end test lives in `e2e/`.
- The Playwright suite builds the extension, loads it into a persistent Chromium profile (the Playwright browser; the extension targets Chrome) and routes Kakuyomu and 小説家になろう to local fixtures. A mock provider is added when a provider call exists. No test calls a real provider.
- Test data is synthetic. A real novel episode is never committed (AGENTS.md §4.3).
- In Vitest and Playwright, the string passed to `test` or `it` carries the `Test<Subject>_<Given>_<When>_<Then>` form of AGENTS.md §4.1.

## 7. Toolchain

| Tool | Package | Use |
| --- | --- | --- |
| pnpm | pnpm | Package manager |
| TypeScript | `typescript` | Compiler, strict mode |
| WXT | `wxt` | Build, manifest and entrypoints |
| Svelte | `svelte` | Popup and options UI |
| Svelte Vite plugin | `@sveltejs/vite-plugin-svelte` | Svelte compilation in Vite |
| WXT Svelte module | `@wxt-dev/module-svelte` | Svelte support in WXT |
| Zod | `zod` | Runtime schemas |
| AI SDK | `ai` | Provider calls, messages, errors and the Vercel AI Gateway provider (`createGateway`) |
| AI SDK OpenCode provider | `@opencode/ai-sdk-provider` | OpenCode Go and OpenCode Zen models |
| AI SDK Google provider | `@ai-sdk/google` | Gemini models |
| Biome | `@biomejs/biome` | Lint and format |
| Vitest | `vitest` | Unit tests |
| Playwright | `@playwright/test` | Extension end-to-end tests |
| Happy DOM | `happy-dom` | The document in unit tests |
| Svelte check | `svelte-check` | Type checking of Svelte files |
| TypeScript content mapper | `@sveltejs/ts-content-mapper` | TypeScript 7 content mapping for checking Svelte files |
| Prettier | `prettier` | Formatting of Svelte files |
| Prettier plugin | `prettier-plugin-svelte` | Svelte parser for Prettier |
| Node types | `@types/node` | Configuration files |

Biome covers TypeScript, JavaScript modules, JSON, CSS and HTML; Prettier covers `.svelte` only.

When a dependency is added, removed or upgraded, `pnpm notices` (`scripts/notices.mjs`) regenerates `public/THIRD-PARTY-NOTICES.md` from the installed dependency tree, including the runtime packages from the development tree (`wxt` and its transitive `@wxt-dev/browser`). It ships with the extension, as does `public/LICENSE.md`.

No ESLint is added. WXT supplies the browser API types; `@types/chrome` is added only if a `chrome`-only API is used.
