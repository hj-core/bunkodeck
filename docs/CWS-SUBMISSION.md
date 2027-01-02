# CWS submission notes

| Field | Value |
| --- | --- |
| Title | Chrome Web Store submission notes for BunkoDeck 0.5.0 |
| Authority | none |
| Related | PRD-001, TDD-001 |
| Last Updated | 2027-01-02 |

Working notes for the Chrome Web Store listing. They carry no rule; the privacy policy is
`PRIVACY.md`.

## Listing

- Single purpose: translate the Japanese web-novel episode the user opens into Traditional
  Chinese in the page, with translation rules the user keeps per novel.
- Privacy policy URL: the published `PRIVACY.md`.
- Interface language: Traditional Chinese (Taiwan); the listing text can be English as well.

## Permission justifications

| Permission | Justification |
| --- | --- |
| `storage` | Saves the API keys, settings, translation rules and episode translations on the device. |
| `https://kakuyomu.jp/*` | Reads the open episode of a supported site to translate it. |
| `https://ncode.syosetu.com/*` | The same for 小説家になろう. |
| `https://novel18.syosetu.com/*` | The same for the 18+ works of 小説家になろう; see the review note. |
| `https://opencode.ai/*` | Sends translation requests to OpenCode Go or OpenCode Zen, and sends the API key to the provider's model-list endpoint (`/v1/models`) to list models, when the user selected it; model-list requests carry no novel text. |
| `https://generativelanguage.googleapis.com/*` | Sends translation requests to Gemini, and sends the API key to the provider's model-list endpoint (`/v1beta/models`) to list models, when the user selected it; model-list requests carry no novel text. |
| `https://ai-gateway.vercel.sh/*` | Sends translation requests to Vercel AI Gateway, and sends the API key to the provider's model-list endpoint (`/v1/models`) to list models, when the user selected it; model-list requests carry no novel text. |

The extension requests no `tabs` permission: the host permissions expose the tab URL on the
supported origins (TR-31).

## novel18.syosetu.com review note

`novel18.syosetu.com` is the 18+ section of 小説家になろう, one of the 2 novel sites the extension
supports. The extension is a general, user-initiated translation utility: it hosts and distributes
no content, shows no adult material of its own, and only reads and translates the episode the user
has already opened. Access to 18+ works goes through the site's own age verification, which the
extension neither bypasses nor alters. The host permission is required for the extension to work
on those episodes at all.

## Remote code and bundled URL literals

Every script is bundled and no remote code is loaded or evaluated (TR-34). The built
`background.js` carries URL string literals from bundled dependencies (`ai`,
`@opencode/ai-sdk-provider`, `@ai-sdk/google` and `@ai-sdk/gateway`): `ai-gateway.vercel.sh`,
`oidc.vercel.com`, `api.vercel.com`, `api.openai.com`, `api.anthropic.com`, `api.x.ai`,
`ai-sdk.dev`, `vercel.com`, `ai.google.dev`, `docs.cloud.google.com`, `youtube.com`/`youtu.be`
and `json-schema.org`. `ai-gateway.vercel.sh` is used by the selected Vercel provider. The
Vercel literals `oidc.vercel.com` and `api.vercel.com` remain unreachable at runtime: the adapter
always passes the stored `vercel` credential as `apiKey`, so no code path resolves
`AI_GATEWAY_API_KEY` or OIDC. The remaining provider literals and the unreachable `@ai-sdk/google`
Live API `WebSocket` code are also unreachable at runtime. The extension contacts only the
selected provider (NFR-PRIV-04, TR-130). That code and those literals are recorded here for the
automated static scanners, with no code change.

The built bundles also retain Zod's unreachable JIT fallback (the empty-string `Function` probe
and the compiler factory). The global Zod config is set before any schema is constructed, so no
schema is built or parsed with the JIT. The fallback is unreachable at runtime and is recorded
here for the automated static scanners.

## Data-use disclosures

- No data is sold, and none is shared beyond the translation requests and model-list requests sent to the selected provider; model-list requests carry the API key and no novel text.
- No analytics, telemetry or crash reporting.
- No remote code.
