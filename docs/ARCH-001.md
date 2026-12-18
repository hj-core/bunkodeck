# ARCH-001: High-level architecture

| Field | Value |
| --- | --- |
| Document ID | ARCH-001 |
| Title | High-level architecture |
| Version | 1.12 |
| Status | Draft |
| Authority | None — guidance |
| Related | PRD-001, TDD-001 |
| Last Updated | 2026-12-18 |

This document gives the high-level shape of the extension: its runtime, components, dependency rule, ports and data flow. It is guidance derived from TDD-001 and creates no rule. Where this document and TDD-001 disagree, TDD-001 wins.

## 1. Runtime

The extension runs in 3 contexts: a Manifest V3 service worker (`entrypoints/background.ts`), a content script on Kakuyomu pages (`entrypoints/content.ts`), and Svelte extension pages (`entrypoints/popup/`, `entrypoints/options/`).

The binding stack record is in TDD-001 §1. The toolchain is in CONV-001 §7.

## 2. Component map

The source lives under `src/`, set as the WXT source directory.

```
src/
  entrypoints/
    background.ts
    content.ts
    popup/
    options/
  content/
    run.ts
    in-page.ts
  background/
    handlers.ts
    badge.ts
  domain/
    types.ts
    ports.ts
    errors.ts
  pipeline/
    extract.ts
    batch.ts
    prompt.ts
    validate.ts
    retry.ts
    episode-record-key.ts
    lookup.ts
    source-fingerprint.ts
  adapters/
    kakuyomu.ts
  providers/
    types.ts
    opencode.ts
    openai.ts
    anthropic.ts
    gemini.ts
  storage/
    area.ts
    settings.ts
    catalogs.ts
    episodes.ts
  messaging/
    protocol.ts
  export/
    html.ts
    markdown.ts
  ui/
    ...
```

| Component | Responsibility |
| --- | --- |
| `entrypoints/background.ts` | The service worker. It serves provider requests, reads the API key, and routes typed messages. It holds no translation state. |
| `entrypoints/content.ts` | Runs on a Kakuyomu episode. It extracts paragraphs, injects each translation next to its paragraph, runs the pipeline from the popup's controls, and saves episode checkpoints. |
| `entrypoints/popup/` | The toolbar popup. It holds the translation controls and shows the run's state - progress, view, errors, refusal, key prompt, stale hint, catalog row, provider and model - by reading the tab through messages. |
| `entrypoints/options/` | The options page. It writes API keys, reads a masked hint, and manages models, catalogs, the style and the storage section (usage and range clear); a catalog with a readable structure opens there as a repair draft, while an unreadable one shows C-43 and offers the discard. |
| `content/` | The content-script orchestration and the in-page translation, composed by `entrypoints/content.ts`. |
| `background/` | The service worker's message dispatcher and the toolbar badge mapping, composed by `entrypoints/background.ts`. |
| `domain/` | Value types, the port interfaces and error types. It imports nothing from the rest of the project. |
| `pipeline/` | Pure functions: extraction shaping, batching, prompt assembly, reply validation, append-only retry, episode record key derivation and source fingerprinting. |
| `adapters/` | Implementations of `SiteAdapter`. Kakuyomu is the only one in the first version. |
| `providers/` | Implementations of `Provider` behind one interface. OpenCode Go and OpenCode Zen share one adapter. |
| `storage/` | Typed reads and writes of `chrome.storage.local`, with a Zod schema per stored shape and a migration only where a released version needs one. |
| `messaging/` | The typed message protocol between the extension pages, the content script and the service worker. |
| `export/` | HTML and Markdown serialization of a translated episode. |
| `ui/` | Shared Svelte components and UI modules for the popup, the options page and the in-page translation. |

A checkpoint is a partial stored translation, written after each batch. Reopening an episode resumes a checkpoint when its key, provider, model and source fingerprint match, and discards it otherwise; the checkpoint is deleted when the translation completes or when stored translations are cleared.

## 3. Dependency rule

Dependencies point toward `domain/`, never away from it.

1. `domain/` imports no browser API, no Svelte and no provider module.
2. `pipeline/` imports `domain/` only.
3. `adapters/`, `providers/`, `storage/`, `messaging/` and `export/` import `domain/` and may use browser APIs.
4. `ui/` imports `domain/` types and `messaging/` only. It never imports a provider or touches `chrome.storage` directly.
5. `entrypoints/` compose the modules. `entrypoints/content.ts` and `entrypoints/background.ts` import no Svelte.

A module in an inner layer never imports an outer one.

## 4. Ports and adapters

| Port | Purpose | Adapters in the first version |
| --- | --- | --- |
| `SiteAdapter` | Match a page and read its episode | Kakuyomu |
| `Provider` | Translate one batch and return identified paragraphs | OpenCode Go, OpenCode Zen (one adapter), Gemini, OpenAI, Anthropic |
| `SettingsStore` | Read and write provider, model and view settings; write API keys; read the key hint | `chrome.storage.local` |
| `CatalogStore` | Read and write per-novel catalogs | `chrome.storage.local` |
| `EpisodeStore` | Read and write stored episode translations and checkpoints | `chrome.storage.local` |

A provider adapter owns its request shape, its authentication header and its error mapping. The pipeline never branches on a provider name.

## 5. Data flow

A translation of an open episode:

1. `content.ts` matches the URL through `SiteAdapter` and reads the work ID, the episode ID, the title and the body paragraphs. Each paragraph keeps a stable ID and its ruby structure.
2. It loads the catalog for the work ID; every term pair is kept, with the style and the notes.
3. It derives the stored-translation key from the work ID and the episode ID, injects the stored translation on load for a hit, with C-36 in the popup and the toolbar badge while running or stale.
4. On a miss, the popup's Translate batches the paragraphs and assembles each prompt from the catalog, notes, the style and the rolling context.
5. It sends one typed message per batch to `background.ts`.
6. The service worker selects the provider from the active model, reads the API key, calls the provider adapter and returns the validated paragraphs.
7. `content.ts` detects missing paragraph IDs and sends an append-only follow-up for them.
8. It injects each returned paragraph next to its source, updates progress, and saves an episode checkpoint after each batch.
9. The popup reaches the content script for the run controls and the run state, and reads the key hint and the model list from the service worker; the options page reaches the stores through `messaging/`.

## 6. Manifest V3 constraints

- The service worker can be suspended between messages. It holds no translation state; the content script owns the episode state and persists it.
- The popup closes whenever it loses focus, so the run state lives in the content script and the popup reads it by message.
- A translation is chunked into batches, and one message carries one batch, so a suspension loses at most one batch.
- The full API key is read in the service worker only. The content script and the UI receive only a presence flag and the last 4 characters.
- The extension ships all of its script. No remote code is loaded.
- The content script is the only code that touches the novel page's DOM.
