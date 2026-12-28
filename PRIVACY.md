# Privacy policy

BunkoDeck is a Chrome extension that translates Japanese web novels into Traditional Chinese in
the page. This policy covers the extension and describes what it handles and where that data goes.

Effective 2026-12-28.

## No collection by the developer

The extension has no server, no account, no analytics and no telemetry. The developer collects,
sells and shares no personal data, and the extension has no crash reporting.

## What stays on your device

The extension stores the following in `chrome.storage.local` on your device:

- the API keys you save: one shared by OpenCode Go and OpenCode Zen (`opencode`), one for
  Gemini (`gemini`) and one for Vercel (`vercel`);
- your settings: the view, the default model and the default translation style;
- the translation rules you create for a novel, with their term pairs, notes and style;
- the translations and checkpoints of the episodes you translate.

None of it is sent to the developer. Deleting a key in the options page removes it, clearing
stored translations removes them (all, or a time range), and removing the extension deletes its
local storage.

## What leaves your device

Novel text leaves your device only in a translation request to the provider you selected:

- OpenCode Go and OpenCode Zen, at `https://opencode.ai`;
- Gemini, at `https://generativelanguage.googleapis.com`;
- Vercel, at `https://ai-gateway.vercel.sh`.

Your API key is sent to that provider with translation requests to authenticate them and to the
provider's model-list endpoint to list models; model-list requests carry no novel text. The
extension sends no request to any other endpoint, translates one open episode at a time and keeps
no shared store of translations. The selected provider's own terms and privacy policy apply to
what it receives.

## What the extension reads

It reads the episode you open on Kakuyomu or 小説家になろう, including the 18+ works of
`novel18.syosetu.com`, in order to translate it. It reads only supported-site pages, to translate
an episode or to detect an unsupported page. It requests only the `storage` permission and access
to those sites and the provider endpoints.

## Contact

Questions or reports: open an issue at <https://github.com/hj-core/bunkodeck/issues>.
