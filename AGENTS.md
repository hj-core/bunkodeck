# AGENTS.md — Working agreement

## 1. Project overview

A Manifest V3 Chrome extension that translates Japanese web-novel and light-novel text into Traditional Chinese in the page, using a BYOK model: the user supplies an API key for a provider: OpenCode Go, OpenCode Zen, Gemini or Vercel. Keys and text stay on the device. The extension has no backend and stores no text off-device; a request goes only to the provider the user configured.

Its differentiator is per-novel catalogs: toggleable Japanese-to-Traditional-Chinese term pairs, optional character voice notes, and at most one style, activated by the site and work ID from the URL. Episodes are stored locally and can be exported for offline reading.

The project is a personal reading utility. It uses site-specific adapters for official Japanese web-novel platforms rather than generic crawling; Kakuyomu and 小説家になろう are the first supported sites. It does not scrape episodes in bulk, link to pirated copies, or share stored translations between users. An export is for personal use.

The extension is BunkoDeck. The stack is recorded in TDD-001; code conventions are in CONV-001.

Build only what the product documents and the plan specify. A feature outside them is out of scope; raise it for a decision. Do not widen scope to fill time.

**State.** Current versions are in the header of each product document. History is in git. A temporary handover may summarise state for the next agent; it is not authority.

## 2. Documentation

This file governs how agents work. It is not a product document, and it sits outside the product hierarchy: on a conflict about process, this file wins.

### 2.1 Authority

| Order | Document | Content | Authority |
| --- | --- | --- | --- |
| 1 | `docs/PRD-001.md` | Product behaviour: requirements, page and popup states, privacy and ethics constraints, shipped copy | Highest: wins on behaviour |
| 2 | `docs/TDD-001.md` | Mechanism: architecture, messaging, storage schema, adapters, batching, prompt assembly, validation, retry, caching and operations | Second: subject to PRD-001, wins on mechanism |
| 3 | `docs/UI-001.md` | User interface and interaction design: surface arrangement, visual treatment, interaction flow and visual states | Third: subject to PRD-001 and TDD-001, wins on UI and UX presentation |
| — | `docs/ARCH-001.md` | High-level architecture: module boundaries, dependency rule, data flow, ports and adapters | None: guidance, not a product document |
| — | `docs/CONV-001.md` | Code conventions: tooling, style, naming and tests | None: guidance, not a product document |
| — | `docs/IDS.md` | Identifier classes, their meaning, counters and retirements; kept while identifiers are in use | None: register, not a product document |

The set starts with the 3 product documents, the architecture overview, the conventions document and the register. Add a document when a decision has no owner above it; do not copy a document that does not serve this project.

### 2.2 Rules for documents

- A higher document never points at a lower one. A citation never makes a lower document the source of a rule; authority flows upward only.
- The PRD is self-contained: no other document, no schema identifiers, no implementation terms.
- The TDD depends on the PRD only and references no other document.
- The UI design document depends on the PRD and the TDD only and references no other document.
- The TDD derives mechanism from the PRD and does not create product rules.
- A plan carries schedule, order and the implementation decisions the documents leave open; it repeats no rule.
- A new document declares `Authority` and `Related`, and may depend only on documents above it.
- Keep copy and mechanism apart: labels and wording in the PRD, schemas and algorithms in the TDD.
- Put a stable product requirement in the PRD when a reader or the user can observe what the product provides. Put technical mechanism in the TDD. Put observable UI and UX presentation, surface arrangement, visual treatment and interaction flow in the UI design document.

### 2.3 Identifiers

- `FR-<SCOPE>-NN` — functional requirements in PRD-001.
- `NFR-<SCOPE>-NN` — non-functional requirements in PRD-001.
- `UI-NN` — UI and UX presentation requirements in UI-001.
- `TR-NN` — technical requirements in TDD-001.
- `ADR-NN` — architecture decisions, when they are recorded separately.
- `C-NN` — shipped copy in PRD-001.

A scope is an uppercase word. The scope list and the counter of each scope are in `docs/IDS.md`. Each scope has its own counter. The scope is part of the identifier: an identifier never moves scope.

Mint an identifier only when code, a test or a review must cite the rule; otherwise cite the section. Numbers are minted in document order within their class or scope, zero-padded to 2 digits and to 3 from 100. Tests and reviews cite the identifier, never the prose. Identifiers are opaque: a split of a document does not renumber them, a section never anchors them, and a withdrawn identifier is never reused.

Where no identifier owns a mechanism fact, cite the TDD section, for example `TDD-001 §5`. The citation locates the mechanism and creates no rule; an identifier always wins over a section citation.

**Counters.** `docs/IDS.md` records the highest number minted for each class, with retired numbers noted beside it. A new identifier takes that number plus one, never a number near its neighbours and never one recovered from a gap. A series continues across documents, so a new identifier takes the next number wherever it lands. `docs/IDS.md` is the authority for allocation: allocate there, add the identifier to the owning document, and advance the register in the same change. The document that receives the identifier takes the version bump (§2.4). A counter never decreases. A class with no members is minted when its first requirement is written.

### 2.4 Changing decisions

A decision recorded in these documents stands until new evidence reverses it. Record the change in the document that owns it — behaviour in the PRD, mechanism in the TDD — and bump its version. Versions are `MAJOR.MINOR`: MAJOR when a recorded decision is reversed or a rule is withdrawn, MINOR for every other change; a version never decreases. Never edit the PRD to fit the implementation. The PRD has no changelog; git history is the record.

Behaviour changes land in the PRD first, then the TDD, then the plan if timing changes. Mechanism changes land in the TDD and never alter a PRD rule. A visual, interaction or UX-presentation change lands in the UI design document and leaves every PRD and TDD requirement valid unchanged. A PRD or TDD requirement that a visual, interaction or UX-presentation change would affect is misfiled and moves to the UI design document. PRD and TDD requirements change only for a new feature, product rule or technical mechanism change.

When a decision is withdrawn, leave a note where it lived and retire its identifier (§2.3).

This file changes the same way: by user decision, recorded in the change itself.

### 2.5 Tone and wording

- Write to inform, not to persuade. No pitch voice, evaluative adjectives, metaphors, or rhetorical questions.
- Say each thing once, in the section that owns it. Reference it elsewhere; do not restate it.
- One idea per sentence, present tense. Prefer active voice: "The user can set the style", not "the style may be set by the user". Use passive when the actor is unknown or irrelevant.
- Use `must`, `can`, and `may` deliberately. Never `should` or `we`; `would` only in a conditional.
- One name per thing, used everywhere; do not rotate synonyms for paragraph, batch, catalog, term, style, adapter, provider, API key, or episode.
- Digits for quantities, times, and dates: 7 days, 20 paragraphs, 08:00, 2026-11-03.
- Cut filler: "in order to", "it is important to note", "various", "as needed", "etc.".
- Copy lives only in PRD-001, as an exact string with its C- ID. Never paraphrase or retranslate it in code, tests, or another document. Japanese source text and Traditional Chinese output are data, not copy.

## 3. Workflow and roles

A phase is a single plan. PLAN drafts it, BUILD executes it, and REVIEW reviews both. The user starts each loop and accepts its result; a role does not accept its own work, and no agent hands work to another. A role is a mode of work, not a separate agent: one session may act as PLAN for one request and as BUILD for the next, at the user's direction.

`.tmp` is the control repository: a private git repository, version-controlled separately from the project repository. It holds the plan container, the handovers and the review artifacts; nothing under it enters the project repository. Its commits are made only with the user's permission.

### 3.1 Workflow

**Plan loop**

- Entry: the user asks PLAN for an implementation plan and, when another session will build, a build handover for BUILD.
- Draft: PLAN slices the work into subtasks, each a proposed commit, sized for a single review.
- Write: PLAN writes the plan block directly to `.tmp/plan/PLAN.active.md`, the plan container, and the build handover to `.tmp/handover/`.
- Review: the user and REVIEW review the plan and reply with feedback.
- Revise: PLAN revises the plan and answers every point in writing.
- Artifact: a plan revision N is filed under `.tmp/review/` as `<PLAN-ID>__plan.r<N>.delta.diff`, numbered from `r1` and compared against the previous revision; the files are deleted when the plan is accepted. The plan container is a git working tree in the control repository: the staged block is the revision REVIEW holds, and the delta is a path-limited `git diff` of it. PLAN stages the block after sending it, and never copies a revision elsewhere to produce a diff.
- Repeat: review and revision continue until the user accepts the plan; PLAN does not accept its own plan.
- Relay: PLAN relays REVIEW's verdict and every finding, with its severity and status, to the user.
- Record: plan numbers are 3 digits and are never reused. A plan kept beyond its phase is archived with the accepted commit hashes, verdicts, and gates.

**Build loop**

- Entry: the user asks BUILD to read the build handover, if any, and the plan block in the container. There is no separate copy.
- Implement: BUILD implements the next change, proposes a commit message, and hard-stops before committing. An instruction to make a change is not approval to commit it; the user's acceptance of the proposed commit is that approval.
- Artifact: review artifacts are filed under `.tmp/review/` as `<PLAN-ID>__<SUB>.diff` and `<PLAN-ID>__<SUB>.message` for a proposal, and `<PLAN-ID>__<SUB>.r<N>.delta.diff` (with `.r<N>.diff` when the full diff returns) for revision N, numbered from `r1`, never overwriting an earlier artifact. `<SUB>` is the subtask label (`S1`, `S2`, …), and a delta compares against the previous revision.
- Diff: when a review uses files, the staged tree is the revision under review and the working tree is the revision being prepared; before a revision, `git diff` is empty. A proposal stages the change first, so its full diff is `git diff --cached`; a revision's delta is `git diff` against the revision REVIEW holds, then staged after sending. The full diff returns as `.r<N>.diff` when a fix changes a reviewed line.
- Review: the user and REVIEW review the proposed commit and reply with feedback.
- Revise: BUILD revises, answers every point in writing, and proposes the commit again.
- Repeat: review and revision continue until the user accepts the proposed commit.
- Relay: BUILD relays REVIEW's verdict and every finding, with its severity and status, to the user.
- Commit: BUILD commits the accepted change, records the subtask as the Sessions rule requires, and continues to the next change without stopping; it stops again only at the next proposal.
- Clean: after the accepted commit, BUILD deletes the temporary diff, message, and delta files; `git show` carries the diff and the message.

**Sessions**

- Session: one REVIEW session serves a whole phase; the first review starts it and later reviews resume it. Its ID is recorded in the plan header and in the active block, and it is resumed for every review.
- Restart: start a new session when the phase changes, the session is lost, or the user directs one.
- Record: the plan block is the review record, not a copy of every finding. When a subtask's commit is accepted, its line records the commit hash and the final REVIEW verdict. A finding left unaddressed is registered in the block's `Open findings` with its severity, status and reason, recorded without softening; an addressed finding is not repeated. A finding accepted without change is closed with its reason. Every unaddressed finding is disposed at plan closure: accepted without change, or registered as a deferred item or a candidate activity.

**Handovers**

- Snapshot: a handover is a snapshot, not a plan or a living record. It declares `Authority: none`.
- Content: it carries the state, the decisions not to reopen, the evidence owed, and the open findings. It names the plan it continues and the code revision it describes; a later session reads it before the plan it continues.
- No rules: it repeats no rule from the plan; it points to the plan and records only what a fresh session cannot recover from it.
- Numbering: it is numbered in its own 3-digit sequence and kept in `.tmp/handover/`; a number is never reused. The register at `.tmp/handover/REGISTER.md` lists every handover, and its row is added in the same change that writes the handover.
- Immutable: it is not edited after it is handed over. A correction is a new handover; the earlier file stays as the record of the state it described.
- Audit: it can be audited as a review artifact; it is not reviewed as a plan.

### 3.2 Shared rules

- Read the PRD, then the TDD. Start from behaviour, not from the code.
- The plan orders the work; the PRD and TDD remain the authority. A subtask that conflicts with them stops the work until the plan is corrected.
- Never invent product behaviour. If a rule is missing, or rules disagree, stop and ask.
- Do not claim more than the owning document claims. If a limit is missing, raise it for a decision.
- Raise decisions in the conversation and get them confirmed before they become document text.
- Keep behaviour and mechanism in step within one change: code that alters behaviour needs the document patch in the same change. The change is the plan's, not each commit's: a plan may land the documents first (§2.4) as long as it lands the code before it closes.
- Do not edit a session you do not own, such as the REVIEW session.
- Prefer the harness's built-in file tools over shell equivalents: use `read` (with `offset` and `limit`) instead of `cat`/`sed -n`, `grep`/`glob` instead of shell `grep`/`ls`, and `edit`/`write` instead of shell redirection or `sed`. Use the shell for commands, tests, git and operations the built-in tools do not cover.
- Context economy: Read only the sections, line ranges or matches a task needs; read a full file only when surrounding invariants, callers or a broader check require it. Delegate broad read-only discovery to a read-only search subagent when one is available, and ask for a short summary with file:line pointers. Read the governing spec lines and surrounding code before editing.
- When there is no code change, run `pnpm quickcheck` instead of `pnpm check`; code changes require the full `pnpm check`.
- Aim for a clean approach over a workaround. Before adopting a workaround, side channel or hidden state, raise the trade-off and get the user's approval.

### 3.3 PLAN

**Purpose.** Produce the plan and, when another session will build, the build handover that BUILD executes.

**Does.** Reads the documents and the code; analyses gaps, contradictions and risks; slices the work into reviewable subtasks; writes the plan and, when needed, the build handover (§3.1); revises the plan and answers review feedback in writing.

**Does not.** Edit project files or code (the plan container in the control repository is PLAN's own document), run migrations or tests, or decide product questions on the user's behalf.

**Output.** An ordered plan of subtasks. Each subtask names its dependencies, the identifiers it implements, its acceptance check, and the constraints BUILD must not miss. The build handover names the decisions BUILD must not reopen. Implementation detail is left to BUILD. Done when the user accepts the plan.

### 3.4 BUILD

**Purpose.** Execute the accepted plan, commit by commit.

**Does.** Reads the build handover when one exists; writes code, schema, migrations, tests and scripts; patches the documents that follow from a confirmed decision; bumps versions.

**Must.** Keep the PRD and the TDD authoritative; follow §4.1 and §4.2; initialise the repository if it has none; leave the repository in a state where the gate recorded in CONV-001 passes.

**Escalates.** Stops the subtask and asks for a decision when the plan is wrong, incomplete, or meets an unforeseen case. It states what the plan assumes, what it found, and the options. It does not improvise around a defect or force a subtask that no longer fits. BUILD amends the plan block for the change before work resumes.

**Does not.** Work outside the plan, change a recorded decision without following §2.4, or edit a document to match the code.

**Done when.** Every subtask is accepted and committed.

### 3.5 REVIEW

**Purpose.** Review plans and proposed commits against the documents.

**Does.** Reads the plan or the proposed commit and verifies every claim in it; checks the authority rules, the invariants, the privacy constraints, and that each changed rule carries a test (§4.1) or that the plan sequences the test into a later subtask; replies with findings, each with a severity and a file reference. The checks the author highlights inform the review and never bound it.

**Does not.** Edit files, assume a finding is resolved without checking, or reopen a resolved finding without new evidence.

**Severity.** Blocker — cannot ship, or breaks an authority rule. Major — wrong behaviour or an unsound design. Minor — precision, wording, or a missing test. Nano — cosmetic, or a single word with no effect on behaviour, mechanism, or a rule; it is recorded and fixed when the fix is reasonable, otherwise accepted without change.

**Output.** For a plan, a verdict on whether it is buildable. For a proposed commit, a verdict and the status of every previous finding. Each claim cites where it was verified.

## 4. Engineering

### 4.1 Testing

Write the test first for the translation pipeline: prompt assembly, catalog matching, stored-translation keys, batching and paragraph IDs, response validation, append-only retry, ruby handling, and DOM injection and export. Write it after for popup and UI handlers.

Every minted `TR-`, `FR-`, `NFR-` and `UI-` identifier has at least one test, and a commit carries its tests, unless the plan sequences the test into a later subtask. A `UI-` identifier has at least one behaviour, existence or accessibility test; exact visual values, geometry and visual order are not pinned. `ADR-` and `C-` identifiers carry no test. End-to-end tests cover an episode translation on the Kakuyomu adapter, catalog activation by work ID, a retry for a missing paragraph ID, a stored-translation hit, each view toggle, and export. Every privacy or security rule has at least one positive and one negative test, for example that an API key never reaches a log and that text is sent only to the configured provider.

Tests do not depend on execution order or shared mutable state.

Name tests `Test<Subject>_<Given>_<When>_<Then>`, with exactly one segment for each part and Given, When and Then implied by position. The `Test` prefix is mandatory, the name has no spaces, and an unexported subject is capitalised after it (`TestResolveToday_...`). `<Subject>` is the exported MixedCaps form of the subject, initialisms included (`URLFor`, not `UrlFor`), and one token: the function, `TypeMethod` (for example `SessionStorePut`), a message name (`MessageTranslate`) or a template name (`TemplatePopup`). The four-segment form covers top-level test functions only. Uppercase initialisms apply to every test name and case label, including subtest labels and loop case labels used as assertion messages (`CJK`, `ID`, `HTML`, `JSON`, `UI`, `HTTP`). A table has one `Then` in its top-level name: the assertion the whole table makes. Each subtest names its case, and a table splits into separate tests only when the assertion logic differs. For example `TestResponseValidate_MissingParagraphID_Checked_Rejected`. Put the owning identifier in a comment above the test; where no identifier owns the fact, cite the TDD section. In a table cite the identifier per subtest or list the covered identifiers above the table. Use table-driven tests with descriptive subtest names, not one top-level test per case.

### 4.2 Commit messages

Use Conventional Commits: `type(scope): summary`.

- Types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `perf`, `revert`.
- Scope names the area touched, in lowercase letters, digits, dot, underscore or hyphen — for example `content`, `background`, `popup`, `storage`, `prompt`, `cache`, `export`, `adapter`, or `docs`.
- Summary: imperative, lowercase initial, no trailing period. The subject line, `type(scope): summary`, is 72 characters or fewer.

The body explains what changed and why, not how. Wrap each body line at 72 characters or fewer. When a change has a clear before and after, the body starts with two paragraphs: the first begins `Before:` and describes the previous behaviour or state; the second begins `After:` and describes the resulting behaviour or state. Leave one blank line between the two paragraphs. Omit the pair when the contrast adds nothing or there is no previous state to describe. Cite the rule identifiers the commit implements, one per line when there are several.

When the repository provides a `.githooks/commit-msg` hook, enable it once per clone with `git config --local include.path ../.gitconfig`.

### 4.3 Repository and data

- No credentials, private keys, keystores, or `.env` files with values in the repository. A `.env.example` template with no values is allowed. A BYOK API key is supplied by the user at runtime: never commit it, log it, or include it in a fixture.
- Prototype data is synthetic. Do not add real personal data or a real novel episode. Use synthetic Japanese text, or a licensed or public-domain sample with its source noted.
- Temporary plans, handovers, and review files live under `.tmp/` and never enter the project repository.

### 4.4 Extension constraints

- Manifest V3 forbids remote code. Every script ships in the extension package.
- Request the narrowest permissions that a documented need justifies; a new permission is a product decision.
- The service worker can be suspended at any time. Durable state lives in `chrome.storage`, not in worker memory.
