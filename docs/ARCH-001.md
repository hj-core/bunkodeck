# ARCH-001: High-level architecture

| Field | Value |
| --- | --- |
| Document ID | ARCH-001 |
| Title | High-level architecture |
| Version | 1.39 |
| Status | Final |
| Authority | None — guidance |
| Related | PRD-001, TDD-001, UI-001 |
| Last Updated | 2027-01-02 |

This document gives the high-level shape of the extension: its runtime contexts, component boundaries, dependency direction, ports and end-to-end data flow. It is guidance derived from TDD-001 and creates no rule. PRD-001 owns product behaviour, TDD-001 owns mechanism and UI-001 owns presentation; where this document and an owning document disagree, the owning document wins. An identifier in parentheses names the owning requirement; a `TDD-001 §N` citation locates a mechanism fact that no identifier owns.

## 1. Runtime

The extension is a Manifest V3 extension (TR-01) that runs in 3 runtime contexts (TR-02):

- a service worker that dispatches messages, serves provider requests and reads the full API key;
- a content script on Kakuyomu and 小説家になろう episode pages (FR-SITE-01) that owns episode state and the in-page translation;
- extension pages for the popup and the options page, built with Svelte.

The stack and build baseline are recorded in TDD-001 §1.

## 2. Component map

The source layers and runtime contexts have the following responsibilities; TDD-001 TR-05 owns the exact layout.

| Component | Responsibility |
| --- | --- |
| `domain/` | Concept value types and identifiers, port interfaces and the failure model (TR-05, TR-53). It imports no browser API, Svelte, provider or Zod (TR-101). |
| `pipeline/` | Pure translation functions over domain types: source shaping, batching, prompt assembly, reply validation and fingerprinting (TR-05, TR-101). |
| `schemas/` | Zod schemas at trust boundaries, shared by storage, messaging, providers and export, plus failure schemas (TR-03, TR-05). |
| `adapters/` | `SiteAdapter` implementations for Kakuyomu and 小説家になろう (TR-09, TR-10, TR-103). |
| `providers/` | `Provider` implementations behind one port, with provider request retry policy and error mapping (TR-18, TR-19, TR-20). |
| `storage/` | Store port implementations over `chrome.storage.local`, including schema validation and in-memory record migrations (TR-22, TR-23, TR-26). |
| `messaging/` | The typed message protocol between extension pages, the content script and the service worker (TR-06, TR-102). |
| `export/` | HTML and Markdown serialization of a translated episode and the catalog file codec (TR-29, TR-51, TR-86). |
| `ui/` | Shared Svelte components and UI modules for the popup, options page and in-page surface (TR-05). Presentation rules live in UI-001. |
| `content/` | Content-script orchestration, episode state, in-page injection and reaction to clear events (TR-05, TR-08, TR-48, TR-123). |
| `background/` | Service-worker message dispatch, toolbar badge state and provider request lifecycle (TR-05, TR-45, TR-56). |
| `entrypoints/` | Composition of the modules into the runtime contexts (TR-02, TR-05). |

## 3. Dependency rule

Dependencies point inward toward `domain/`; an inner layer never imports an outer one. `domain/` imports no browser API, Svelte, provider module or Zod, and the domain concept modules do not import the `failure` module (TR-101). TDD-001 TR-101 owns the exact allowed import matrix for each layer, including the documented `export/` → `ui/` copy edge and the badge exception.

## 4. Ports and adapters

Ports are declared in `domain/`; outer layers implement or consume them (TR-05, TR-101).

| Port | Purpose | Implementations in the first version |
| --- | --- | --- |
| `SiteAdapter` | Match a supported episode URL and read its raw episode (TR-09). | Kakuyomu and 小説家になろう (TR-10, TR-103). |
| `Provider` | Translate a batch and list models for a provider (TR-19). | OpenCode Go and OpenCode Zen over one shared adapter, Gemini and Vercel (TR-111–TR-115). |
| `SettingsStore` | Read and write settings and key records, and read key hints (TR-24, TR-50). | `chrome.storage.local` implementations (TR-22). |
| `CatalogStore` | Read, list, repair, salvage and write per-novel catalogs (TR-46, TR-52, TR-69, TR-121). | `chrome.storage.local` implementations (TR-22). |
| `EpisodeStore` | Read and write stored translations and checkpoints, and clear them (TR-26, TR-47, TR-71). | `chrome.storage.local` implementations (TR-22). |
| `StorageUsageStore` | Read storage usage and the allowed bytes (TR-82). | `chrome.storage.local` implementations (TR-22). |

The AI SDK provider owns the request shape and authentication; the adapter owns its profile base, model list and error mapping (TR-19).

## 5. Data flow

A translation of an open episode follows this path:

1. The content script matches the page URL through the `SiteAdapter` and parses the raw episode; it shapes the raw episode into rendered source text through `pipeline/`, including the source fingerprint (TR-05, TR-09, TR-75, TR-93, TR-105).
2. The session resolves the catalog for the site and work ID and reads the stored translation or checkpoint from `EpisodeStore` (FR-CAT-04, TR-28, TR-72). A stored translation is injected on load without a provider request; a resumed checkpoint restores its leading completed prefix (TR-28, TR-71, TR-72).
3. On a miss, the ordered title, preface, body and afterword stream is batched and each batch prompt is assembled from the effective catalog and the section-scoped context (TR-13, TR-14, TR-57, TR-107, TR-108, TR-133).
4. The content script sends one typed message per batch to the service worker; the worker resolves the selected provider, reads the full API key and calls the `Provider` port (TR-07, TR-19, TR-24, TR-43).
5. The reply is validated in the run path; missing item IDs receive one append-only follow-up, and accepted translations are restored with their paragraph indentation, injected next to their source and reflected in progress (TR-16, TR-17, TR-48, TR-95, TR-139).
6. The leading complete prefix advances the checkpoint through `EpisodeStore`; completion writes the stored translation and deletes the checkpoint (TR-26, TR-71, TR-73).
7. The popup reads session state and sends run controls through messaging, and the options page manages settings, keys, catalogs and storage usage through the same protocol (TR-31, TR-49, TR-77, TR-128).

## 6. Manifest V3 constraints

- The service worker can be suspended between messages. It holds no translation state; the content script owns episode state and persists it through the store ports (TR-08).
- The popup closes when it loses focus, so run state lives in the content script and the popup reads it by message (TR-08, TR-128).
- A translation is chunked into batch messages with a bounded number of batches in flight; a worker suspension loses at most the in-flight batches, and checkpointing limits the fallback to the leading completed prefix (TR-07, TR-43, TR-71, TR-72).
- While at least one provider translation request is pending, the worker keeps its lifetime active through the extension API under a shared active counter; model-list requests do not start the keep-alive (TR-56).
- All scripts ship bundled in the extension; no remote code is loaded or evaluated (TR-34).
- The full API key is read in the service worker only; every other context receives key presence and the masked key hint (TR-24, TR-67).
- The content script is the only runtime context that touches the novel page DOM (TR-02, TR-48).
