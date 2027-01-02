# ARCH-001: High-level architecture

| Field | Value |
| --- | --- |
| Document ID | ARCH-001 |
| Title | High-level architecture |
| Version | 1.38 |
| Status | Final |
| Authority | None — guidance |
| Related | PRD-001, TDD-001, UI-001 |
| Last Updated | 2027-01-02 |

This document gives the high-level shape of the extension: its runtime, components, dependency rule, ports and data flow. It is guidance derived from TDD-001 and creates no rule. Where this document and TDD-001 disagree, TDD-001 wins.

## 1. Runtime

The extension runs in 3 contexts: a Manifest V3 service worker (`entrypoints/background.ts`), a content script on Kakuyomu and 小説家になろう pages (`entrypoints/content.ts`), and Svelte extension pages (`entrypoints/popup/`, `entrypoints/options/`).

The binding stack record is in TDD-001 §1. The toolchain is in CONV-001 §7.

## 2. Component map

The source lives under `src/`, set as the WXT source directory.

```
src/
  entrypoints/
  content/
  background/
  domain/
  schemas/
  pipeline/
  adapters/
  providers/
  storage/
  messaging/
  export/
  ui/
```

| Component | Responsibility |
| --- | --- |
| `entrypoints/background.ts` | The service worker. It serves provider requests, reads the API key, and routes typed messages. It holds no translation state. |
| `entrypoints/content.ts` | Runs on a Kakuyomu or 小説家になろう episode. It extracts the episode title and the preface, body and afterword paragraphs, injects each translation next to its title or paragraph, runs the pipeline from the popup's controls, and saves episode checkpoints. |
| `entrypoints/popup/` | The toolbar popup. It holds the translation controls and shows the run state - progress, view, errors, refusal, key prompt, stale hint, catalog row, keyed provider list, nullable provider and model selection, key presence - by reading the tab through messages. |
| `entrypoints/options/` | The options page. It writes API keys, reads the key hint, refreshes model lists, and manages the default model, catalogs, the style and the shared storage section; a catalog with a readable structure opens there as a repair draft, while an unreadable one shows C-43 and offers the discard. |
| `content/` | The content-script orchestration and the in-page translation, composed by `entrypoints/content.ts`. |
| `background/` | The service worker's message dispatcher, the toolbar badge mapping and the request keep-alive (`keepalive.ts`), composed by `entrypoints/background.ts`. |
| `domain/` | One file per concept: `catalog`, `translation`, `settings`, `provider`, `site` and `storage`, each holding its value types and its ports, and a top-level `failure` module holding all error definitions and issue-detail formatting: the `Failure` types, the provider and storage failure causes and code vocabularies, the low-level `ProviderError` and `StorageError` classes, and the issue-detail formatting helpers (`ISSUE_CODE_PARAM`, `IssueDetail`, `issueCode`, `issueText`). The failure model belongs to the domain; the UI consumes it. The `failure` module imports domain concept value and identifier types only; domain concept modules do not own errors and do not import it. The provider concept holds `ProviderId`, `KeyId` and their mapping; key records and key hints are keyed by `KeyId`. A shared `text` module holds the text-value helpers. It also holds the storage record keys. It imports nothing from the rest of the project. |
| `schemas/` | The Zod record schemas shared by `storage/`, `messaging/`, `providers/` and `export/`, plus the failure schemas. It imports `domain/` and Zod only. |
| `pipeline/` | Pure functions: rendered-source shaping of episode sections, batching, prompt assembly, reply validation and source fingerprinting. |
| `adapters/` | Implementations of `SiteAdapter`. Kakuyomu and 小説家になろう (with its 18+ hosts) in the first version. They extract raw episode-title and preface, body and afterword paragraph parts from the document and do no shaping; `parse` returns a raw episode. |
| `providers/` | Implementations of `Provider` behind one interface, and the request retry policy. OpenCode Go and OpenCode Zen share one adapter and resolve the shared `opencode` key; Gemini has its own and resolves `gemini`; Vercel has its own over the AI SDK Gateway provider and resolves `vercel`. Successful model lists are cached for 5 minutes and can be refreshed; failed lists are not cached. |
| `storage/` | Typed reads and writes of `chrome.storage.local`, with a Zod schema per stored shape and a migration only where a released version needs one. Episode records migrate in memory on read through the version 5 chain without rewriting storage. Key and key-hint records are keyed by `KeyId`. |
| `messaging/` | The typed message protocol between the extension pages, the content script and the service worker. |
| `export/` | HTML and Markdown serialization of a translated episode, and the catalog file JSON. |
| `ui/` | Shared Svelte components and UI modules for the popup, the options page and the in-page translation, including the shared confirmation dialog, storage section, options key-row state, and the failure copy helper; each surface owns where the copy renders. UI and UX presentation rules live in UI-001. |

A checkpoint is a partial stored translation, written when the completed leading prefix advances. Reopening an episode resumes a checkpoint when its key, provider, model and source fingerprint match, and discards it otherwise; the checkpoint is deleted when the translation completes or when stored translations are cleared.

## 3. Dependency rule

Dependencies point toward `domain/`, never away from it.

1. `domain/` imports no browser API, no Svelte and no provider module. Within `domain/`, concept modules never import the `failure` module; the `failure` module may import domain concept types.
2. `pipeline/` imports `domain/` only.
3. `schemas/` imports `domain/` and Zod only.
4. `adapters/` imports `domain/` only and may use browser APIs. `providers/`, `storage/` and `messaging/` import `domain/` and may use browser APIs; they may also import `schemas/`. The adapters extract raw parts and do not import `pipeline/`; `entrypoints/content.ts` shapes the raw episode into rendered source text through the pipeline before the session. `export/` imports `domain/` and `schemas/`, plus the copy module in `ui/`; the copy edge is documented in TDD-001 TR-05.
5. `ui/` imports `domain/` and `messaging/` only. It never imports a provider or touches `chrome.storage` directly.
6. `content/` imports `domain/`, `messaging/`, `pipeline/`, `export/` and `ui/`, and no Svelte component. `background/` imports `domain/`, `messaging/` and `providers/`; the badge imports `messaging/` only, and the background imports no storage, since the stores are injected through domain ports.
7. `entrypoints/` compose the modules. `entrypoints/content.ts` and `entrypoints/background.ts` import no Svelte.

A module in an inner layer never imports an outer one, except the documented `export/` → `ui/copy` edge (TDD-001 TR-05).

## 4. Ports and adapters

| Port | Purpose | Adapters in the first version |
| --- | --- | --- |
| `SiteAdapter` | Match a page and read its episode | Kakuyomu, 小説家になろう |
| `Provider` | Translate one batch, list models and return identified translation items | OpenCode Go, OpenCode Zen (one adapter), Gemini, Vercel |
| `SettingsStore` | Read and write provider, model and view settings; write API keys keyed by `KeyId`; read the key hint | `chrome.storage.local` |
| `CatalogStore` | Read and write per-novel catalogs | `chrome.storage.local` |
| `EpisodeStore` | Read and write stored episode translations and checkpoints | `chrome.storage.local` |
| `StorageUsageStore` | Read the storage usage and the allowed bytes | `chrome.storage.local` |

The AI SDK provider owns the request shape and the authentication header; the adapter owns its profile base, its family method, its descriptor and its error mapping. The pipeline never branches on a provider name.

## 5. Data flow

A translation of an open episode:

1. `content.ts` matches the URL through `SiteAdapter` and parses the raw episode: the adapter extracts the site, the work ID, the episode ID, the work title, the episode title and the preface, body and afterword paragraph raw parts from the document. `content.ts` shapes the raw episode into rendered source text through the pipeline; paragraph-shaped text retains leading horizontal indentation while prompt preparation trims outer whitespace, the episode title and each section paragraph keep a stable ID, their section and their rendered ruby text, and the shaped episode carries the source fingerprint computed from the episode-title and section paragraph raw parts.
2. It loads the catalog for the site and work ID; every term pair is kept, with the style and the note.
3. It derives the stored-translation key from the site, the work ID and the episode ID, injects the stored translation on load for a hit, with C-36 in the popup and the toolbar badge while running or stale.
4. On a miss, the content script's run batches the ordered translation items, with the episode title in the first batch and all section item lengths counted in the 1200-character budget, and assembles each prompt from the catalog, the note, the style and the rolling context scoped to the section of the batch's first item.
5. It sends one typed message per batch to `background.ts`, keeping at most 2 batches in flight.
6. The service worker selects the provider from the active model, reads the API key, calls the provider adapter and returns the parsed translation items.
7. `content.ts` detects missing item IDs and sends an append-only follow-up for them.
8. It restores the preserved source paragraph indentation on each accepted translation, injects each returned translation item next to its source as its batch completes, updates progress, buffers results that complete ahead of the leading prefix, and saves an episode checkpoint when the leading complete prefix advances.
9. The popup reaches the content script for the run controls and the run state, and reads key presence and model lists from the service worker; saving or deleting a key clears affected model caches and updates presence live; the options page reaches the stores through `messaging/` and has the refresh control for keyed providers.

## 6. Manifest V3 constraints

- The service worker can be suspended between messages. It holds no translation state; the content script owns the episode state and persists it.
- The popup closes whenever it loses focus, so the run state lives in the content script and the popup reads it by message.
- A translation is chunked into batches, and one message carries one batch; at most 2 batches are in flight, so a suspension loses at most the in-flight batches.
- While at least one translation provider request is pending, the service worker calls a trivial extension API every 20 s under a shared active counter and clears it when the last request settles; model-list requests are excluded. The worker still holds no translation state, and a suspension falls back to the checkpoint.
- The full API key is read in the service worker only. The content script and the UI receive only a presence flag and the last 4 characters.
- The extension ships all of its script. No remote code is loaded.
- The content script is the only code that touches the novel page's DOM.
