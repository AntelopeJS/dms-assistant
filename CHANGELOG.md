# Changelog

`@antelopejs/dms-assistant` starts at 0.1.0. It continues `@antelopejs/dms-ai` 0.10.1, whose entries follow, and `@antelopejs/dms-builder` 0.10.1, whose entries are in [its changelog](https://github.com/AntelopeJS/dms-builder/blob/main/packages/dms-builder/CHANGELOG.md).

## v0.13.1

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.13.0...v0.13.1)

### 🩹 Fixes

- **activity:** List an approved Codex patch once per file ([#396](https://github.com/AntelopeJS/dms-assistant/pull/396))
- **sidecar:** Keep queued messages when the sidecar restarts ([#397](https://github.com/AntelopeJS/dms-assistant/pull/397))
- **acp:** Let Gemini CLI ask the person a question ([#398](https://github.com/AntelopeJS/dms-assistant/pull/398))
- **acp:** Always ask before another server's tool runs on Gemini CLI ([#399](https://github.com/AntelopeJS/dms-assistant/pull/399))
- **approvals:** Stop asking for absolute Windows paths inside the project ([#401](https://github.com/AntelopeJS/dms-assistant/pull/401))
- **secrets:** Refuse .env by the short name Windows also gives it ([#402](https://github.com/AntelopeJS/dms-assistant/pull/402))
- **secrets:** Refuse .env by every name Windows opens it with ([#403](https://github.com/AntelopeJS/dms-assistant/pull/403))
- **acp:** Run the DMS tools Gemini CLI names without a card ([#409](https://github.com/AntelopeJS/dms-assistant/pull/409))

### 💅 Refactors

- **sidecar:** Deduplicate unit tests, helpers, and fixtures ([#404](https://github.com/AntelopeJS/dms-assistant/pull/404))
- **sidecar:** Deduplicate providers, agent helpers, and codex protocol types ([#405](https://github.com/AntelopeJS/dms-assistant/pull/405))
- **frontend-vue:** Remove unused code and deduplicate helpers and tests ([#406](https://github.com/AntelopeJS/dms-assistant/pull/406))
- **tests:** Deduplicate sidecar integration harnesses and e2e helpers ([#407](https://github.com/AntelopeJS/dms-assistant/pull/407))
- **root:** Deduplicate lifecycle helpers, tests, and unused files ([#408](https://github.com/AntelopeJS/dms-assistant/pull/408))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#360](https://github.com/AntelopeJS/dms-assistant/pull/360))

### ❤️ Contributors

- Antony Rizzitelli

## v0.13.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.12.0...v0.13.0)

### 🚀 Enhancements

- Move to dms 0.34, with the corrections of the review ([#395](https://github.com/AntelopeJS/dms-assistant/pull/395))

### 🔥 Performance

- **sidecar:** Replay a running turn's text in one frame per passage ([#370](https://github.com/AntelopeJS/dms-assistant/pull/370))
- **sidecar:** Save the history one conversation at a time ([#363](https://github.com/AntelopeJS/dms-assistant/pull/363))
- **sidecar:** Scan the project's imports from the folder listing ([#368](https://github.com/AntelopeJS/dms-assistant/pull/368))
- **sidecar:** Drop expired change sets in one git call ([#364](https://github.com/AntelopeJS/dms-assistant/pull/364))
- **sidecar:** Read a change set's diffs in one git call ([#365](https://github.com/AntelopeJS/dms-assistant/pull/365))
- **chat:** Keep the rows a new snapshot did not change ([#367](https://github.com/AntelopeJS/dms-assistant/pull/367))
- **sidecar:** Count each chat's changed files in one pass ([#378](https://github.com/AntelopeJS/dms-assistant/pull/378))
- **sidecar:** Keep a tool result's image bytes out of the history ([#371](https://github.com/AntelopeJS/dms-assistant/pull/371))
- **chat:** Redraw the open history once a minute ([#366](https://github.com/AntelopeJS/dms-assistant/pull/366))
- **chat:** Send a returning chat only what it lacks ([#369](https://github.com/AntelopeJS/dms-assistant/pull/369))
- **channels:** End the browser streams before the core waits for them ([#380](https://github.com/AntelopeJS/dms-assistant/pull/380))
- **sidecar:** Check a turn's edits while the host settles ([#382](https://github.com/AntelopeJS/dms-assistant/pull/382))
- **pages:** Remember each page's source file across restarts ([#383](https://github.com/AntelopeJS/dms-assistant/pull/383))
- **chat:** Ask for the open chat before reporting the page ([#384](https://github.com/AntelopeJS/dms-assistant/pull/384))
- **chat:** Bring the conversation list with the hello ([#386](https://github.com/AntelopeJS/dms-assistant/pull/386))
- **assistant:** Skip the member read when a platform owner's rights are checked ([#385](https://github.com/AntelopeJS/dms-assistant/pull/385))
- **sidecar:** Stop asking the DMS what the user may do at each stream open ([#387](https://github.com/AntelopeJS/dms-assistant/pull/387))

### 🩹 Fixes

- **deps:** Update dependency @anthropic-ai/claude-agent-sdk to v0.3.358 ([#361](https://github.com/AntelopeJS/dms-assistant/pull/361))
- Defects found in the W682491ed-19 code review ([#362](https://github.com/AntelopeJS/dms-assistant/pull/362))
- Stored history, sign-in, approvals and deletions ([#377](https://github.com/AntelopeJS/dms-assistant/pull/377))
- **settings:** Write one save after the other ([#376](https://github.com/AntelopeJS/dms-assistant/pull/376))
- **codex:** Send a Stop pressed before Codex reports the turn started ([#388](https://github.com/AntelopeJS/dms-assistant/pull/388))
- **chat:** Show a Codex edit as waiting while its patch waits for approval ([#389](https://github.com/AntelopeJS/dms-assistant/pull/389))
- **sidecar:** Repair five defects of the slop audit ([#390](https://github.com/AntelopeJS/dms-assistant/pull/390))
- **onboarding:** Correct the Copied label, a config key and French wording ([#392](https://github.com/AntelopeJS/dms-assistant/pull/392))
- **claude:** Start two chats at once without failing one ([#393](https://github.com/AntelopeJS/dms-assistant/pull/393))

### 📖 Documentation

- **changelog:** Upgrade notes of dms-assistant 0.12.0 ([#359](https://github.com/AntelopeJS/dms-assistant/pull/359))

### 🏡 Chore

- **deps:** Update non-major dependencies ([#379](https://github.com/AntelopeJS/dms-assistant/pull/379))

### ✅ Tests

- **sidecar:** Wait for the last save before removing its folder ([#381](https://github.com/AntelopeJS/dms-assistant/pull/381))
- **sidecar:** Prove the secret-file guard in every approval mode ([#391](https://github.com/AntelopeJS/dms-assistant/pull/391))
- Delete duplicate tests and stop green runs waiting for a browser report ([#394](https://github.com/AntelopeJS/dms-assistant/pull/394))

### 🤖 CI

- Stop saving pnpm stores that no later run restores ([#375](https://github.com/AntelopeJS/dms-assistant/pull/375))
- Split the assistant's integration journeys over four jobs ([#372](https://github.com/AntelopeJS/dms-assistant/pull/372))
- Skip apt when Chromium's libraries are already on the runner ([#373](https://github.com/AntelopeJS/dms-assistant/pull/373))
- Cut the browser suites into 15 shards of equal seconds ([#374](https://github.com/AntelopeJS/dms-assistant/pull/374))

#### ⚠️ Breaking Changes

- Move to dms 0.34, with the corrections of the review ([#395](https://github.com/AntelopeJS/dms-assistant/pull/395))

  - **Update this module together with `@antelopejs/dms` 0.34**,
  `@antelopejs/interface-dms` 0.24 and `@antelopejs/core` 1.27.2.
  - **A missing MySQL or MariaDB driver installs `@antelopejs/sql`**,
  which replaces `@antelopejs/mysql`.

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.11.0...v0.12.0)

### Upgrade notes

- **Upgrade together with the DMS:** move `@antelopejs/core` to 1.27, `@antelopejs/dms` to 0.33, `@antelopejs/dms-frontend` to 0.15 and `@antelopejs/api` to 1.10 with this module and your other DMS modules. Core refuses a mix of old and new ones. A project still on dms 0.32 must stay on dms-assistant 0.11 ([#358](https://github.com/AntelopeJS/dms-assistant/pull/358)).
- **Follow "Before you upgrade" of the [DMS 0.33.0 release](https://github.com/AntelopeJS/dms/releases/tag/v0.33.0) first.** The assistant's own configuration does not change.
- **Page checks that submit forms:** in Code mode, the assistant can check a page by submitting its forms, with the DMS tool `page_verify_submit`. This writes real records and asks for no confirmation, as `page_verify` with `submit: true` did on DMS 0.32 ([#358](https://github.com/AntelopeJS/dms-assistant/pull/358)).
- **Auto review asks about more commands:** one with a variable or the output of another command in a path, such as `cat "$PWD/a.ts"`, or with a wildcard that matches a file that always asks, such as `ls *.json` beside `package.json`. [How Auto review reads a command](https://dms.antelopejs.com/docs/modules/assistant/settings#how-auto-review-reads-a-command) lists the cases ([#357](https://github.com/AntelopeJS/dms-assistant/pull/357)).
- **Links count as the file they reach:** a read through a link that leaves the project asks, a dependency in the root `node_modules` of a monorepo included ([#357](https://github.com/AntelopeJS/dms-assistant/pull/357)).
- **Gemini CLI, GitHub Copilot CLI and OpenCode:** a read or a search that names a `.env` file is refused, and an approval covers one call only ([#357](https://github.com/AntelopeJS/dms-assistant/pull/357)).
- **Undo and Redo keep the lines written after the change set.** `POST /ai/changes/:id/undo` and `/ai/changes/:id/redo` answer `422` and change nothing when later lines overlap. Send `{ "dropOverlaps": true }` to undo and drop those lines ([#349](https://github.com/AntelopeJS/dms-assistant/pull/349)).

### 🚀 Enhancements

- Run on dms 0.33.0 and interface-dms 0.23.0 ([#358](https://github.com/AntelopeJS/dms-assistant/pull/358))

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#350](https://github.com/AntelopeJS/dms-assistant/pull/350))
- **deps:** Update claude code and agent sdk ([#353](https://github.com/AntelopeJS/dms-assistant/pull/353))
- **deps:** Update claude code and agent sdk ([#354](https://github.com/AntelopeJS/dms-assistant/pull/354))
- **deps:** Update claude code and agent sdk ([#355](https://github.com/AntelopeJS/dms-assistant/pull/355))
- **deps:** Install one copy of the Claude Code binary ([#343](https://github.com/AntelopeJS/dms-assistant/pull/343))
- **frontend-vue:** Say what the AI received on the Only you see this card ([#347](https://github.com/AntelopeJS/dms-assistant/pull/347))
- **frontend-vue:** Resolve with AI covers the open comments of every page ([#348](https://github.com/AntelopeJS/dms-assistant/pull/348))
- Make approvals, Auto review and open chat streams more precise ([#357](https://github.com/AntelopeJS/dms-assistant/pull/357))
- **sidecar:** Undoing a change set keeps the lines written after it ([#349](https://github.com/AntelopeJS/dms-assistant/pull/349))
- **sidecar:** Name in Analyst's prompt the fields a strict DMS answers ([#351](https://github.com/AntelopeJS/dms-assistant/pull/351))

### 💅 Refactors

- Import each name from the module that declares it ([#345](https://github.com/AntelopeJS/dms-assistant/pull/345))

### 📖 Documentation

- Rewrite the assistant's guide from 14 pages to 8 ([#344](https://github.com/AntelopeJS/dms-assistant/pull/344))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#352](https://github.com/AntelopeJS/dms-assistant/pull/352))

#### ⚠️ Breaking Changes

- Run on dms 0.33.0 and interface-dms 0.23.0 ([#358](https://github.com/AntelopeJS/dms-assistant/pull/358))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.10.6...v0.11.0)

### 🚀 Enhancements

- Run on dms 0.32.0 and interface-dms 0.22.0 ([#342](https://github.com/AntelopeJS/dms-assistant/pull/342))

### 🔥 Performance

- Keep long conversations responsive and lighten the sidecar ([#337](https://github.com/AntelopeJS/dms-assistant/pull/337))
- **frontend:** Load the assistant's startup code once a user is signed in ([#338](https://github.com/AntelopeJS/dms-assistant/pull/338))
- **frontend:** Keep the assistant strip's room free from the first paint ([#339](https://github.com/AntelopeJS/dms-assistant/pull/339))
- **frontend:** Draw the connect block with the New mockup page ([#340](https://github.com/AntelopeJS/dms-assistant/pull/340))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#341](https://github.com/AntelopeJS/dms-assistant/pull/341))

#### ⚠️ Breaking Changes

- Run on dms 0.32.0 and interface-dms 0.22.0 ([#342](https://github.com/AntelopeJS/dms-assistant/pull/342))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.6

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.10.5...v0.10.6)

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#333](https://github.com/AntelopeJS/dms-assistant/pull/333))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#334](https://github.com/AntelopeJS/dms-assistant/pull/334))
- Build and typecheck with TypeScript 7 ([#335](https://github.com/AntelopeJS/dms-assistant/pull/335))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.5

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.10.4...v0.10.5)

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#323](https://github.com/AntelopeJS/dms-assistant/pull/323))
- **deps:** Update claude code and agent sdk ([#324](https://github.com/AntelopeJS/dms-assistant/pull/324))
- **deps:** Update claude code and agent sdk ([#325](https://github.com/AntelopeJS/dms-assistant/pull/325))
- **deps:** Update claude code and agent sdk ([#326](https://github.com/AntelopeJS/dms-assistant/pull/326))
- **deps:** Update non-major dependencies ([#329](https://github.com/AntelopeJS/dms-assistant/pull/329))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#322](https://github.com/AntelopeJS/dms-assistant/pull/322))
- **deps:** Update node.js types ([#327](https://github.com/AntelopeJS/dms-assistant/pull/327))
- **deps:** Update pnpm to v10.34.10 ([#328](https://github.com/AntelopeJS/dms-assistant/pull/328))
- Pin released interface-dms and dms (Wfd02531b-16) ([#331](https://github.com/AntelopeJS/dms-assistant/pull/331))

### ✅ Tests

- Open the user-data contract chat with the subject's name (Wfd02531b-11) ([#330](https://github.com/AntelopeJS/dms-assistant/pull/330))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.4

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.10.3...v0.10.4)

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#321](https://github.com/AntelopeJS/dms-assistant/pull/321))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#320](https://github.com/AntelopeJS/dms-assistant/pull/320))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.3

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.10.2...v0.10.3)

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#317](https://github.com/AntelopeJS/dms-assistant/pull/317))
- **deps:** Depend on the stable @antelopejs/dms-eslint-plugin

### 🏡 Chore

- **frontend-vue:** Design systems that restyle shape, type, shell and… ([#319](https://github.com/AntelopeJS/dms-assistant/pull/319))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.2

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.10.1...v0.10.2)

### 🚀 Enhancements

- **sidecar:** Run mockup_verify as a read tool without an approval card ([#314](https://github.com/AntelopeJS/dms-assistant/pull/314))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.1

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.10.0...v0.10.1)

### 🚀 Enhancements

- **assistant:** Give the agent a .dms/scratch folder and count waiting approvals in the tab title ([#312](https://github.com/AntelopeJS/dms-assistant/pull/312))

### 🩹 Fixes

- **panel:** Drop the header close, colour the modes, contain long replies, open flush ([#311](https://github.com/AntelopeJS/dms-assistant/pull/311))
- **sidecar:** Stop reading markup tag ends and escaped quotes as paths outside the project ([#313](https://github.com/AntelopeJS/dms-assistant/pull/313))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.9.0...v0.10.0)

### 🚀 Enhancements

- Mockup UX rework in dms: side panels with a rail that stays, no… ([#307](https://github.com/AntelopeJS/dms-assistant/pull/307))

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#300](https://github.com/AntelopeJS/dms-assistant/pull/300))
- **deps:** Update claude code and agent sdk ([#309](https://github.com/AntelopeJS/dms-assistant/pull/309))
- **deps:** Accept interface-dms 0.21.0 and dms 0.31.0 ([#310](https://github.com/AntelopeJS/dms-assistant/pull/310))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#301](https://github.com/AntelopeJS/dms-assistant/pull/301))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.9 ([#302](https://github.com/AntelopeJS/dms-assistant/pull/302))

### ❤️ Contributors

- Antony Rizzitelli

## v0.9.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.8.1...v0.9.0)

### 🩹 Fixes

- Dms, dms-frontend and api ready to release together on… ([#299](https://github.com/AntelopeJS/dms-assistant/pull/299))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.1

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.8.0...v0.8.1)

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#290](https://github.com/AntelopeJS/dms-assistant/pull/290))
- Erase a deleted user's conversations on Hook.USER_DELETED ([#292](https://github.com/AntelopeJS/dms-assistant/pull/292))
- Erase a deleted user from the change sets on Hook.USER_DELETED ([#293](https://github.com/AntelopeJS/dms-assistant/pull/293))
- **deps:** Update claude code and agent sdk ([#294](https://github.com/AntelopeJS/dms-assistant/pull/294))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.7 ([#280](https://github.com/AntelopeJS/dms-assistant/pull/280))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.8 ([#296](https://github.com/AntelopeJS/dms-assistant/pull/296))

### ✅ Tests

- Run the shared user-data contract over the module's tables ([#291](https://github.com/AntelopeJS/dms-assistant/pull/291))

### 🤖 CI

- Use resolvable runner expressions in ci.yml ([#295](https://github.com/AntelopeJS/dms-assistant/pull/295))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.7.0...v0.8.0)

### 🩹 Fixes

- **deps:** Update @antelopejs/agent-skills to ~0.12.0 ([#282](https://github.com/AntelopeJS/dms-assistant/pull/282))
- Promote work/2026-12-11-the-mockup-viewer-answers-the-partner-s-2dd5f0ae to main ([#288](https://github.com/AntelopeJS/dms-assistant/pull/288))
- **deps:** Update @antelopejs/dms to ~0.28.0 and interface-dms to ~0.19.0 ([#289](https://github.com/AntelopeJS/dms-assistant/pull/289))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#281](https://github.com/AntelopeJS/dms-assistant/pull/281))

### ✅ Tests

- **e2e:** Settle the page before the logout journey acts ([#287](https://github.com/AntelopeJS/dms-assistant/pull/287))

### 🤖 CI

- Run each journeys suite in its own weighted shards and skip journeys on docs-only pull requests ([#284](https://github.com/AntelopeJS/dms-assistant/pull/284))

### ❤️ Contributors

- Antony Rizzitelli

## v0.7.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.6.1...v0.7.0)

### 🩹 Fixes

- **deps:** Pin the Claude SDK and Claude Code to exact versions ([#278](https://github.com/AntelopeJS/dms-assistant/pull/278))
- **sidecar:** Pass the Windows sidecar suite again ([#273](https://github.com/AntelopeJS/dms-assistant/pull/273))
- **deps:** Update claude code and agent sdk ([#277](https://github.com/AntelopeJS/dms-assistant/pull/277))
- Promote work/2026-12-10-the-seven-dms-skills-ship-in-antelopejs-6b53b435 to main ([#276](https://github.com/AntelopeJS/dms-assistant/pull/276))

### 💅 Refactors

- **frontend:** Check frontend-vue with Knip and remove its dead code ([#269](https://github.com/AntelopeJS/dms-assistant/pull/269))
- Run knip in full and remove the exports nothing uses ([#275](https://github.com/AntelopeJS/dms-assistant/pull/275))

### 📖 Documentation

- **agents:** Drop prose that restates a check or a script ([#270](https://github.com/AntelopeJS/dms-assistant/pull/270))

### 📦 Build

- **deps:** Depend on the stable tooling-configs 0.11.1 ([#271](https://github.com/AntelopeJS/dms-assistant/pull/271))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#272](https://github.com/AntelopeJS/dms-assistant/pull/272))

### ❤️ Contributors

- Antony Rizzitelli

## v0.6.1

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.6.0...v0.6.1)

### 🚀 Enhancements

- **pages:** Tag every custom component with its level and made-of list ([#265](https://github.com/AntelopeJS/dms-assistant/pull/265))

### 🩹 Fixes

- **strip:** Carry the rail on the open drawer and keep the composer's send button whole ([#266](https://github.com/AntelopeJS/dms-assistant/pull/266))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#267](https://github.com/AntelopeJS/dms-assistant/pull/267))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.23 ([#268](https://github.com/AntelopeJS/dms-assistant/pull/268))

### 🤖 CI

- **e2e:** Run every journey and the integration journeys on pull requests ([#264](https://github.com/AntelopeJS/dms-assistant/pull/264))

### ❤️ Contributors

- Antony Rizzitelli

## v0.6.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.5.2...v0.6.0)

### 🚀 Enhancements

- **sidecar:** Give both providers the project's instructions and the DMS prompt ([#231](https://github.com/AntelopeJS/dms-assistant/pull/231))
- **sidecar:** Run Codex's chat modes like Claude's, with its model, effort and plan mode ([#234](https://github.com/AntelopeJS/dms-assistant/pull/234))
- **sidecar:** Answer Codex's request_user_input on the chat's question card ([#238](https://github.com/AntelopeJS/dms-assistant/pull/238))
- **sidecar:** Keep a conversation's agent session across a sidecar restart ([#237](https://github.com/AntelopeJS/dms-assistant/pull/237))
- Run the assistant on Gemini CLI, GitHub Copilot CLI and OpenCode over ACP ([#243](https://github.com/AntelopeJS/dms-assistant/pull/243))
- **sidecar:** Serve the DMS skills to the ACP agents through load_skill ([#246](https://github.com/AntelopeJS/dms-assistant/pull/246))
- Promote work/2026-12-04-dms-mockup-ux-problems-in-panel-toggles-caaffeec to main ([#229](https://github.com/AntelopeJS/dms-assistant/pull/229))
- Builder and Analyst assistant modes, Analyst reading data through /dms/mcp ([#199](https://github.com/AntelopeJS/dms-assistant/pull/199))
- **sidecar:** Ground Analyst turns with the attached page ([#247](https://github.com/AntelopeJS/dms-assistant/pull/247))
- **analyst:** Perform dashboard actions confirmed on the approval card ([#208](https://github.com/AntelopeJS/dms-assistant/pull/208))
- Promote work/2026-12-06-fix-the-bugs-and-gaps-found-in-the-2026-93556d1c to main ([#255](https://github.com/AntelopeJS/dms-assistant/pull/255))
- Promote work/2026-12-04-design-system-rollout-land-alessaloisio-63196624 to main ([#228](https://github.com/AntelopeJS/dms-assistant/pull/228))
- Promote work/2026-12-07-ai-agents-and-mockup-entry to main ([#262](https://github.com/AntelopeJS/dms-assistant/pull/262))

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#215](https://github.com/AntelopeJS/dms-assistant/pull/215))
- **deps:** Update dependency @anthropic-ai/claude-agent-sdk to ^0.3.336 ([#222](https://github.com/AntelopeJS/dms-assistant/pull/222))
- **deps:** Restore @antelopejs/dms floor and move to tooling-configs ~0.10.22 ([#226](https://github.com/AntelopeJS/dms-assistant/pull/226))
- **routes:** Answer onboarding refusals with translation keys ([#233](https://github.com/AntelopeJS/dms-assistant/pull/233))
- **activity:** Name each logged call by its tool item, not its provider's tool name ([#235](https://github.com/AntelopeJS/dms-assistant/pull/235))
- **deps:** Update claude code and agent sdk ([#241](https://github.com/AntelopeJS/dms-assistant/pull/241))
- **sidecar:** Turn off the ACP agents' own skill folders while Machine-local skills is off ([#250](https://github.com/AntelopeJS/dms-assistant/pull/250))
- **frontend-vue:** Lead every mockup prompt with the skill it must use ([#257](https://github.com/AntelopeJS/dms-assistant/pull/257))

### 💅 Refactors

- **sidecar:** Replace Claude tool names with a provider-neutral ToolItem model ([#232](https://github.com/AntelopeJS/dms-assistant/pull/232))

### 🏡 Chore

- **deps:** Update @antelopejs/tooling-configs to v0.10.20 ([#219](https://github.com/AntelopeJS/dms-assistant/pull/219))
- **deps:** Update @antelopejs/tooling-configs to v0.10.21 ([#223](https://github.com/AntelopeJS/dms-assistant/pull/223))
- **deps:** Update antelopejs tooling configs ([#224](https://github.com/AntelopeJS/dms-assistant/pull/224))
- **deps:** Update dependency @antelopejs/interface-dms to v0.17.7 ([#225](https://github.com/AntelopeJS/dms-assistant/pull/225))
- **deps:** Update non-major dependencies ([#254](https://github.com/AntelopeJS/dms-assistant/pull/254))

### ❤️ Contributors

- Antony Rizzitelli
- Thomas

## v0.5.2

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.5.1...v0.5.2)

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#204](https://github.com/AntelopeJS/dms-assistant/pull/204))
- **deps:** Update antelopejs packages ([#213](https://github.com/AntelopeJS/dms-assistant/pull/213))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.19 ([#194](https://github.com/AntelopeJS/dms-assistant/pull/194))

### 🤖 CI

- Name matrix jobs by OS and compute the runners once in select ([#211](https://github.com/AntelopeJS/dms-assistant/pull/211))

### ❤️ Contributors

- Antony Rizzitelli

## v0.5.1

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.5.0...v0.5.1)

### 🩹 Fixes

- **onboarding:** Follow a remembered connection once the signed-in user loads ([#201](https://github.com/AntelopeJS/dms-assistant/pull/201))
- **deps:** Update claude code and agent sdk, and wait out pnpm's release age ([#203](https://github.com/AntelopeJS/dms-assistant/pull/203))
- **lint:** Satisfy antelopejs(no-inherited-key-lookup) ([#206](https://github.com/AntelopeJS/dms-assistant/pull/206))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#198](https://github.com/AntelopeJS/dms-assistant/pull/198))

### ✅ Tests

- **onboarding:** Accept a finished analysis on reopen and cover the late-memory resume guard ([#205](https://github.com/AntelopeJS/dms-assistant/pull/205))

### 🤖 CI

- Drop the repo-local playground lockfile check ([#202](https://github.com/AntelopeJS/dms-assistant/pull/202))

### ❤️ Contributors

- Antony Rizzitelli

## v0.5.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.4.1...v0.5.0)

### 🩹 Fixes

- **deps:** Pin the e2e playground to the released dms-frontend 0.11.15 ([#196](https://github.com/AntelopeJS/dms-assistant/pull/196))
- **deps:** Bump core, dms and tooling-configs and satisfy no-inherited-key-lookup ([#200](https://github.com/AntelopeJS/dms-assistant/pull/200))

### 🏡 Chore

- **deps:** Update node.js types ([#195](https://github.com/AntelopeJS/dms-assistant/pull/195))
- **deps:** Update non-major dependencies ([#197](https://github.com/AntelopeJS/dms-assistant/pull/197))

### ❤️ Contributors

- Antony Rizzitelli

## v0.4.1

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.4.0...v0.4.1)

### 🩹 Fixes

- **deps:** Update non-major dependencies ([#176](https://github.com/AntelopeJS/dms-assistant/pull/176))
- **deps:** Update dependency @antelopejs/agent-skills to >=0.8.2 <0.10.0 ([#175](https://github.com/AntelopeJS/dms-assistant/pull/175))

### 📦 Build

- **deps:** Move to @antelopejs/tooling-configs 0.10.15 ([#188](https://github.com/AntelopeJS/dms-assistant/pull/188))
- **ci:** Run codex-latest on the runner expression ([#189](https://github.com/AntelopeJS/dms-assistant/pull/189))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.16 ([#192](https://github.com/AntelopeJS/dms-assistant/pull/192))

### ✅ Tests

- **sidecar:** Match only a fresh echo_reply in the wire collector's next ([#190](https://github.com/AntelopeJS/dms-assistant/pull/190))
- **e2e:** Drop the logout 401 known failures ([#191](https://github.com/AntelopeJS/dms-assistant/pull/191))

### 🤖 CI

- Use 2vcpu blacksmith runner in codex-latest ([#193](https://github.com/AntelopeJS/dms-assistant/pull/193))

### ❤️ Contributors

- Antony Rizzitelli

## v0.4.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.3.5...v0.4.0)

### 📦 Build

- **deps:** Require @antelopejs/dms-frontend 0.11.11 ([#187](https://github.com/AntelopeJS/dms-assistant/pull/187))

### 🏡 Chore

- **deps:** Update dependency jsdom to v31 ([#177](https://github.com/AntelopeJS/dms-assistant/pull/177))
- **deps:** Update dependency release-it to v21 ([#178](https://github.com/AntelopeJS/dms-assistant/pull/178))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.12 ([#174](https://github.com/AntelopeJS/dms-assistant/pull/174))
- **deps:** Move to @antelopejs/dms 0.25.0 ([#180](https://github.com/AntelopeJS/dms-assistant/pull/180))
- **deps:** Update @antelopejs/tooling-configs to 0.10.14 ([#181](https://github.com/AntelopeJS/dms-assistant/pull/181))
- **deps:** Move to @antelopejs/dms 0.25.2 ([#182](https://github.com/AntelopeJS/dms-assistant/pull/182))

### 🤖 CI

- Update tooling-configs to 0.10.11 and move every job onto Blacksmith ([#173](https://github.com/AntelopeJS/dms-assistant/pull/173))

#### ⚠️ Breaking Changes

- **deps:** Require @antelopejs/dms-frontend 0.11.11 ([#187](https://github.com/AntelopeJS/dms-assistant/pull/187))

### ❤️ Contributors

- Antony Rizzitelli

## v0.3.5

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.3.4...v0.3.5)

### 🩹 Fixes

- **sidecar:** Undo with the later change sets takes only the sender's own ([#157](https://github.com/AntelopeJS/dms-assistant/pull/157))
- **sidecar:** Check the state and choose the targets of undo and redo under the checkpoint lock ([#166](https://github.com/AntelopeJS/dms-assistant/pull/166))
- **sidecar:** Accept codex releases from 0.166.0 up to the next major ([#170](https://github.com/AntelopeJS/dms-assistant/pull/170))
- **sidecar:** List in the chat's Undo preview only later sets of conversations the person may use ([#168](https://github.com/AntelopeJS/dms-assistant/pull/168))
- **sidecar:** Generate the Codex types from 0.172.0 and test the latest release nightly ([#171](https://github.com/AntelopeJS/dms-assistant/pull/171))

### 📖 Documentation

- **formal:** Sync the change sets model to a commit of this repository ([#167](https://github.com/AntelopeJS/dms-assistant/pull/167))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/mongodb to v1.8.15 ([#161](https://github.com/AntelopeJS/dms-assistant/pull/161))
- **deps:** Update dependency @antelopejs/rethinkdb to v1.10.8 ([#162](https://github.com/AntelopeJS/dms-assistant/pull/162))
- **deps:** Land the tooling configs and Claude Code / agent SDK updates ([#169](https://github.com/AntelopeJS/dms-assistant/pull/169))
- **deps:** Update dependency rimraf to v6.1.4 ([#158](https://github.com/AntelopeJS/dms-assistant/pull/158))

### ✅ Tests

- **installed:** Install the tarball without the repo's pnpm run settings ([#160](https://github.com/AntelopeJS/dms-assistant/pull/160))
- **e2e:** Count only /ai/* requests sent after the logout answered in the logout journey ([#164](https://github.com/AntelopeJS/dms-assistant/pull/164))
- **sidecar:** Settle the chat ownership checks on the reply to their own echo ([#165](https://github.com/AntelopeJS/dms-assistant/pull/165))

### 🤖 CI

- Gate the merge queue on integration through a verdict job ([#156](https://github.com/AntelopeJS/dms-assistant/pull/156))

### ❤️ Contributors

- Antony Rizzitelli

## v0.3.4

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.3.3...v0.3.4)

### 🩹 Fixes

- Restore the integration member signup and move to dms 0.24 ([#151](https://github.com/AntelopeJS/dms-assistant/pull/151))
- **sidecar:** Honour the conversation owner in change set actions and host reports ([#150](https://github.com/AntelopeJS/dms-assistant/pull/150))
- **frontend:** Stop the assistant when the session ends ([#153](https://github.com/AntelopeJS/dms-assistant/pull/153))
- **onboarding:** Give every ticked screen a page in Build directly ([#154](https://github.com/AntelopeJS/dms-assistant/pull/154))
- **onboarding:** Refuse a second connection of another engine ([#155](https://github.com/AntelopeJS/dms-assistant/pull/155))

### 🤖 CI

- **frontend-vue:** Typecheck the frontend and builder tests ([#152](https://github.com/AntelopeJS/dms-assistant/pull/152))

### ❤️ Contributors

- Antony Rizzitelli

## v0.3.3

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.3.2...v0.3.3)

### 🩹 Fixes

- **sidecar:** Route every conversation request through one ownership gate ([#145](https://github.com/AntelopeJS/dms-assistant/pull/145))
- **deps:** Update claude code and agent sdk ([#141](https://github.com/AntelopeJS/dms-assistant/pull/141))

### 🏡 Chore

- **deps:** Update dependency oxlint-tsgolint to v7.0.2008 ([#147](https://github.com/AntelopeJS/dms-assistant/pull/147))
- **deps:** Update pnpm/action-setup action to v6.1.1 ([#146](https://github.com/AntelopeJS/dms-assistant/pull/146))

### ✅ Tests

- **sidecar:** Wait for change set actions before checking chat ownership ([#148](https://github.com/AntelopeJS/dms-assistant/pull/148))

### ❤️ Contributors

- Antony Rizzitelli

## v0.3.2

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.3.1...v0.3.2)

### 🩹 Fixes

- **deps:** Move to interface-dms 0.16 and dms 0.23 ([#142](https://github.com/AntelopeJS/dms-assistant/pull/142))

### 🏡 Chore

- **lint:** Adopt tooling-configs 0.10 and lint frontend-vue ([#143](https://github.com/AntelopeJS/dms-assistant/pull/143))

### ❤️ Contributors

- Antony Rizzitelli

## v0.3.1

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.3.0...v0.3.1)

### 🩹 Fixes

- **deps:** Update claude code and agent sdk ([#140](https://github.com/AntelopeJS/dms-assistant/pull/140))

### 📦 Build

- **deps:** Move off the remaining AntelopeJS previews ([#137](https://github.com/AntelopeJS/dms-assistant/pull/137))

### 🏡 Chore

- **deps:** Move the playgrounds and frontend onto dms 0.22 and interface-dms 0.15 ([5f13dac](https://github.com/AntelopeJS/dms-assistant/commit/5f13dacff0de52e39dc9b104f4be454f583b231e))
- **deps:** Lock the frontend on interface-dms 0.15 ([54d2a6a](https://github.com/AntelopeJS/dms-assistant/commit/54d2a6a2bdf27228b32f1177c49fd5fb2d28a185))

### 🤖 CI

- Drop the dms-control cache names ([6cafa31](https://github.com/AntelopeJS/dms-assistant/commit/6cafa31763864907e7aeee1c08f2e75229c1a4f8))
- Re-sync the AntelopeJS pack for the release app ([#138](https://github.com/AntelopeJS/dms-assistant/pull/138))
- Stop forwarding the retired RELEASE_GITHUB_TOKEN ([#139](https://github.com/AntelopeJS/dms-assistant/pull/139))

### ❤️ Contributors

- Antony Rizzitelli

## v0.3.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.9...v0.3.0)

### 🚀 Enhancements

- **chat:** Confirm copied assistant answers ([#110](https://github.com/AntelopeJS/dms-assistant/pull/110))

### 🔥 Performance

- Reload the builder module once per AI build, not after every write ([#126](https://github.com/AntelopeJS/dms-assistant/pull/126))

### 🩹 Fixes

- Stop the channel reconnect loop that takes the assistant offline after Build it ([#123](https://github.com/AntelopeJS/dms-assistant/pull/123))
- Count the assistant's status per owner and close idle Claude CLIs ([#125](https://github.com/AntelopeJS/dms-assistant/pull/125))
- **builder:** Say every table is mapped already on connect ([#124](https://github.com/AntelopeJS/dms-assistant/pull/124))
- **claude:** Drop the stale effort when a restarted query has thinking off ([#127](https://github.com/AntelopeJS/dms-assistant/pull/127))
- Build a mockup's percentage KPI in Safe mode instead of a substitute ([#122](https://github.com/AntelopeJS/dms-assistant/pull/122))
- Pin interface-dms to the version dms next depends on ([#129](https://github.com/AntelopeJS/dms-assistant/pull/129))
- Scope the assistant status's last error to the signed-in owner ([#130](https://github.com/AntelopeJS/dms-assistant/pull/130))
- **ci:** Run the formal checks and two sidecar tests on Windows ([#131](https://github.com/AntelopeJS/dms-assistant/pull/131))
- **deps:** Pin a matching dms and interface-dms preview pair ([#132](https://github.com/AntelopeJS/dms-assistant/pull/132))
- **deps:** Depend on the stable @antelopejs/dms, @antelopejs/interface-core, @antelopejs/interface-dms, @antelopejs/interface-dms-builder and @antelopejs/core

### 💅 Refactors

- Remove the preview_blocks tool and its chat card ([#128](https://github.com/AntelopeJS/dms-assistant/pull/128))

### 📖 Documentation

- **readme:** Lead with the onboarding and the mockup flow ([#119](https://github.com/AntelopeJS/dms-assistant/pull/119))
- Add Onboarding and Mockups pages and rewrite the assistant guide ([#121](https://github.com/AntelopeJS/dms-assistant/pull/121))
- **readme:** Say mockups sketch the custom parts ([#133](https://github.com/AntelopeJS/dms-assistant/pull/133))

### 🏡 Chore

- Delete the dangling verify skill links ([#118](https://github.com/AntelopeJS/dms-assistant/pull/118))

### ✅ Tests

- **e2e:** Run every verify journey in the Playwright suites ([#115](https://github.com/AntelopeJS/dms-assistant/pull/115))
- Port the inventory's dms-assistant lines off dms-control ([#116](https://github.com/AntelopeJS/dms-assistant/pull/116))
- **e2e:** Run the suites from journeys configs and delete the verify skills ([#117](https://github.com/AntelopeJS/dms-assistant/pull/117))

### 🤖 CI

- Cache and export both the dms-control and dms-e2e e2e names ([#120](https://github.com/AntelopeJS/dms-assistant/pull/120))

#### ⚠️ Breaking Changes

- Remove the preview_blocks tool and its chat card ([#128](https://github.com/AntelopeJS/dms-assistant/pull/128))

### ❤️ Contributors

- Antony Rizzitelli
- Oikantik Basu

## v0.2.9

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.8...v0.2.9)

### 🚀 Enhancements

- **assistant:** Mockup assistant, Safe-mode tool surface and onboarding database access ([#112](https://github.com/AntelopeJS/dms-assistant/pull/112))

### 🩹 Fixes

- **deps:** Move the playgrounds and the sidecar to the stable @antelopejs/dms releases ([#105](https://github.com/AntelopeJS/dms-assistant/pull/105))
- **playground:** Pin the stable @antelopejs/dms range in both playgrounds ([#106](https://github.com/AntelopeJS/dms-assistant/pull/106))
- **onboarding:** Say the assistant reads counts, never row values ([#107](https://github.com/AntelopeJS/dms-assistant/pull/107))
- **deps:** Require @antelopejs/dms 0.21.3 and @antelopejs/agent-skills 0.8.2 ([#113](https://github.com/AntelopeJS/dms-assistant/pull/113))

### ❤️ Contributors

- Antony Rizzitelli

## v0.2.8

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.7...v0.2.8)

### 🩹 Fixes

- **sidecar:** Give Claude sessions the Grep and Glob tools ([#79](https://github.com/AntelopeJS/dms-assistant/pull/79))
- **onboarding:** Open a page just built once the site layout serves its route ([#89](https://github.com/AntelopeJS/dms-assistant/pull/89))
- **settings:** Require the assistant UI's header to change a guard rail ([#84](https://github.com/AntelopeJS/dms-assistant/pull/84))
- **sidecar:** Read MSYS drive paths as the CLI does in the secret-file guard ([#81](https://github.com/AntelopeJS/dms-assistant/pull/81))
- **e2e:** Make the watch restart after an onboarding connection finish ([#100](https://github.com/AntelopeJS/dms-assistant/pull/100))
- **build:** Run the playgrounds on the dms preview that the interface-dms-builder pin needs ([#101](https://github.com/AntelopeJS/dms-assistant/pull/101))
- **e2e:** Run the dev-frontend journeys on the dms preview that settles the dashboard ([#103](https://github.com/AntelopeJS/dms-assistant/pull/103))
- **deps:** Depend on the stable @antelopejs/dms, @antelopejs/interface-dms and @antelopejs/interface-dms-builder

### 📦 Build

- Accept the interface-dms-builder version without SampleDatabaseRows ([#99](https://github.com/AntelopeJS/dms-assistant/pull/99))

### ✅ Tests

- **e2e:** Run the verify skill's journeys as a Playwright suite in CI ([#90](https://github.com/AntelopeJS/dms-assistant/pull/90))
- **builder:** Update the stale verify-dms-builder journeys ([#97](https://github.com/AntelopeJS/dms-assistant/pull/97))
- **e2e:** Expect the reload during a watch restart to recover ([#102](https://github.com/AntelopeJS/dms-assistant/pull/102))

### 🤖 CI

- Pick the tier with the shared ci-tier action ([#98](https://github.com/AntelopeJS/dms-assistant/pull/98))

### ❤️ Contributors

- Antony Rizzitelli

## v0.2.7

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.6...v0.2.7)

### 🩹 Fixes

- **settings:** Show only the offline notice while the sidecar is off ([#82](https://github.com/AntelopeJS/dms-assistant/pull/82))
- Keep the frontend-vue test files out of the published package ([#93](https://github.com/AntelopeJS/dms-assistant/pull/93))

### 📦 Build

- Move to @antelopejs/tooling-configs 0.8 and the three-tier CI ([#77](https://github.com/AntelopeJS/dms-assistant/pull/77))

### 🏡 Chore

- **ci:** Remove the claude-freshness check ([#76](https://github.com/AntelopeJS/dms-assistant/pull/76))
- Remove the leftovers of the dms-ai and dms-builder merge ([#80](https://github.com/AntelopeJS/dms-assistant/pull/80))
- Remove the Orb section and the Amp scripts ([#91](https://github.com/AntelopeJS/dms-assistant/pull/91))

### ✅ Tests

- **verify:** Expect the retired single mode to be ignored at the next start ([#86](https://github.com/AntelopeJS/dms-assistant/pull/86))
- **formal:** Add formal targets for the assistant's ownership, deletion and stored-state rules ([#83](https://github.com/AntelopeJS/dms-assistant/pull/83))
- **formal:** Add formal targets for connection analysis and agent file access ([#87](https://github.com/AntelopeJS/dms-assistant/pull/87))
- **formal:** Read generated stored entries back from JSON in the load check ([#88](https://github.com/AntelopeJS/dms-assistant/pull/88))

### ❤️ Contributors

- Antony Rizzitelli

## v0.2.6

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.5...v0.2.6)

### 🩹 Fixes

- **sidecar:** Stop a skill's hooks and @ references from reading .env in Claude sessions ([#75](https://github.com/AntelopeJS/dms-assistant/pull/75))
- **builder:** Accept a database URL or the Claude token only from the assistant's own UI ([#74](https://github.com/AntelopeJS/dms-assistant/pull/74))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.5

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.4...v0.2.5)

### 🩹 Fixes

- **sidecar:** Ask before every command in Claude's Plan only ([#71](https://github.com/AntelopeJS/dms-assistant/pull/71))
- **sidecar:** Switch off skills' inline shell commands in Claude sessions ([#73](https://github.com/AntelopeJS/dms-assistant/pull/73))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.4

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.3...v0.2.4)

### 🩹 Fixes

- **sidecar:** Keep Claude's Grep and Glob away from .env files ([#70](https://github.com/AntelopeJS/dms-assistant/pull/70))
- **builder:** Check a connection through the driver's probe and show how to install a missing driver ([#69](https://github.com/AntelopeJS/dms-assistant/pull/69))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.3

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.2...v0.2.3)

### 📦 Build

- **deps:** Move to the batch drivers and core 1.24.0 ([#68](https://github.com/AntelopeJS/dms-assistant/pull/68))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.2

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.1...v0.2.2)

### 🩹 Fixes

- **builder:** Remove the raw row sample route ([#67](https://github.com/AntelopeJS/dms-assistant/pull/67))
- **builder:** Let only the owner supply a database URL the module connects ([#66](https://github.com/AntelopeJS/dms-assistant/pull/66))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.1

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.2.0...v0.2.1)

### 🩹 Fixes

- **sidecar:** Resolve the sketch check in an installed module ([#65](https://github.com/AntelopeJS/dms-assistant/pull/65))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/v0.1.0...v0.2.0)

### 🩹 Fixes

- **verify:** Run every verify-dms-ai journey on a development backend ([#40](https://github.com/AntelopeJS/dms-assistant/pull/40))
- **onboarding:** Stop asking to connect again after the restart that loads the connection ([#44](https://github.com/AntelopeJS/dms-assistant/pull/44))
- **verify:** Map the sidecar's private-file module to the access feature ([#48](https://github.com/AntelopeJS/dms-assistant/pull/48))
- **onboarding:** Resume the connect popup after a reload or a reopen mid-connect ([#45](https://github.com/AntelopeJS/dms-assistant/pull/45))
- **sidecar:** Refuse every conversation request on another person's conversation ([#57](https://github.com/AntelopeJS/dms-assistant/pull/57))
- **playground:** Install the playground outside the pnpm workspace ([#58](https://github.com/AntelopeJS/dms-assistant/pull/58))
- **onboarding:** Wait for the project to load a corrected URL before following its connection ([#50](https://github.com/AntelopeJS/dms-assistant/pull/50))
- **sidecar:** Check who answers a request and keep a deleted conversation deleted ([#59](https://github.com/AntelopeJS/dms-assistant/pull/59))
- **sidecar:** Keep a deleted conversation closed to turns, restarts and other people ([#60](https://github.com/AntelopeJS/dms-assistant/pull/60))
- **launcher:** Name the assistant once the locale messages load ([#62](https://github.com/AntelopeJS/dms-assistant/pull/62))
- **sidecar:** Give each owner's turn their own page and their own host ([#61](https://github.com/AntelopeJS/dms-assistant/pull/61))
- **onboarding:** Start and answer a connection's analysis from one tab at a time ([#63](https://github.com/AntelopeJS/dms-assistant/pull/63))
- **onboarding:** Open the connect popup once the backend answers after a page load during a restart ([#64](https://github.com/AntelopeJS/dms-assistant/pull/64))
- **sidecar:** ⚠️  Check preview_blocks sketches with the sketch check of @antelopejs/dms ([#54](https://github.com/AntelopeJS/dms-assistant/pull/54))

### 💅 Refactors

- ⚠️  Rename the dms-ai log prefix, sidecar package and sign-in folder to dms-assistant ([#43](https://github.com/AntelopeJS/dms-assistant/pull/43))
- ⚠️  Drop the dms-ai and dms-builder legacy migration steps ([#47](https://github.com/AntelopeJS/dms-assistant/pull/47))
- ⚠️  Rename the remaining dms-ai identifiers to dms-assistant ([#49](https://github.com/AntelopeJS/dms-assistant/pull/49))
- ⚠️  Drop the Full auto readers of stored audit records and transcripts ([#53](https://github.com/AntelopeJS/dms-assistant/pull/53))
- ⚠️  Stop reading the global mode saved before per-provider defaults ([#55](https://github.com/AntelopeJS/dms-assistant/pull/55))
- Lint with the shared assertDmsComponents check of @antelopejs/dms ([#52](https://github.com/AntelopeJS/dms-assistant/pull/52))

### ✅ Tests

- **verify:** Show that a production start runs no sidecar in verify-dms-ai ([#46](https://github.com/AntelopeJS/dms-assistant/pull/46))
- **auth:** Show the retired dms-ai names are refused ([#51](https://github.com/AntelopeJS/dms-assistant/pull/51))
- **evals:** Name the dms-assistant area in the skill cases ([#56](https://github.com/AntelopeJS/dms-assistant/pull/56))

#### ⚠️ Breaking Changes

- **sidecar:** ⚠️  Check preview_blocks sketches with the sketch check of @antelopejs/dms ([#54](https://github.com/AntelopeJS/dms-assistant/pull/54))
- ⚠️  Rename the dms-ai log prefix, sidecar package and sign-in folder to dms-assistant ([#43](https://github.com/AntelopeJS/dms-assistant/pull/43))
- ⚠️  Drop the dms-ai and dms-builder legacy migration steps ([#47](https://github.com/AntelopeJS/dms-assistant/pull/47))
- ⚠️  Rename the remaining dms-ai identifiers to dms-assistant ([#49](https://github.com/AntelopeJS/dms-assistant/pull/49))
- ⚠️  Drop the Full auto readers of stored audit records and transcripts ([#53](https://github.com/AntelopeJS/dms-assistant/pull/53))
- ⚠️  Stop reading the global mode saved before per-provider defaults ([#55](https://github.com/AntelopeJS/dms-assistant/pull/55))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.1.0

[compare changes](https://github.com/AntelopeJS/dms-assistant/compare/a433f6f6f71a329d5ba437c50fbbba2e59c9dfa8...v0.1.0)

### 🚀 Enhancements

- Merge dms-ai and dms-builder into one dms-assistant module ([#3](https://github.com/AntelopeJS/dms-assistant/pull/3))
- **onboarding:** Connect an AI and pick a starting point from one popup ([#9](https://github.com/AntelopeJS/dms-assistant/pull/9))
- **chat:** Redesign the assistant chat ([#8](https://github.com/AntelopeJS/dms-assistant/pull/8))
- **builder:** Register each external database with dms-database and check it live first ([#12](https://github.com/AntelopeJS/dms-assistant/pull/12))
- **onboarding:** Check the database live before writing it, and list the real mockups ([#13](https://github.com/AntelopeJS/dms-assistant/pull/13))
- **activity:** Show an approved call the DMS held as its own Held result and tab ([#33](https://github.com/AntelopeJS/dms-assistant/pull/33))
- **sidecar:** Tell the chat agent that a mockup it creates has source "chat" ([#31](https://github.com/AntelopeJS/dms-assistant/pull/31))

### 🩹 Fixes

- **playground:** Ignore .env so the database connect flow can write its URL ([#22](https://github.com/AntelopeJS/dms-assistant/pull/22))
- **frontend-vue:** Typecheck the chat with the DMS app's ES2022 lib ([#24](https://github.com/AntelopeJS/dms-assistant/pull/24))
- **sidecar:** Start the sidecar only when the project runs in development ([#34](https://github.com/AntelopeJS/dms-assistant/pull/34))
- **onboarding:** Ask for a restart when the project does not reload after a connect ([#30](https://github.com/AntelopeJS/dms-assistant/pull/30))
- **sidecar:** Pass the vitest suite on Windows, credential files owner-only ([#36](https://github.com/AntelopeJS/dms-assistant/pull/36))
- **frontend-vue:** Use the multi-word names of the DMS components that dms 0.20.0 renamed ([#39](https://github.com/AntelopeJS/dms-assistant/pull/39))
- **release:** Start the version at 0.0.0 and the first changelog after the dms-builder import ([#42](https://github.com/AntelopeJS/dms-assistant/pull/42))

### 💅 Refactors

- **builder:** Remove the live-page editor overlay ([#11](https://github.com/AntelopeJS/dms-assistant/pull/11))
- Fix the code behind the dms-assistant suppressions ([#6](https://github.com/AntelopeJS/dms-assistant/pull/6))
- Type construct with the module's config type ([#7](https://github.com/AntelopeJS/dms-assistant/pull/7))
- **frontend-vue:** Lint undefined names with the DMS auto-import globals ([#10](https://github.com/AntelopeJS/dms-assistant/pull/10))
- **builder:** Check what the engine loads at run time instead of asserting it ([#17](https://github.com/AntelopeJS/dms-assistant/pull/17))
- Run the assistant on the dms engine, MCP server and plugin skills ([#19](https://github.com/AntelopeJS/dms-assistant/pull/19))
- **chat:** Draw sketch previews with the DMS sketch node ([#32](https://github.com/AntelopeJS/dms-assistant/pull/32))
- **builder:** Connect databases through dms core and drop the last engine copy ([#20](https://github.com/AntelopeJS/dms-assistant/pull/20))
- **builder:** Prune the database runtime and catalog the builder UI left behind ([#37](https://github.com/AntelopeJS/dms-assistant/pull/37))
- **frontend-vue:** Drop the widget's interim Open button and in-card dot ([#15](https://github.com/AntelopeJS/dms-assistant/pull/15))

### 🏡 Chore

- **guardrails:** Lower the SAFETY ceiling to 2 ([#23](https://github.com/AntelopeJS/dms-assistant/pull/23))
- **frontend-vue:** Lint with the antelopeNuxtConfig preset of tooling-configs ([#41](https://github.com/AntelopeJS/dms-assistant/pull/41))

### ✅ Tests

- **builder:** Split spec functions over the line limit ([#16](https://github.com/AntelopeJS/dms-assistant/pull/16))
- **verify:** Run verify-dms-ai and verify-dms-builder on the merged layout ([#21](https://github.com/AntelopeJS/dms-assistant/pull/21))
- **verify:** Declare standby: false on every verify-dms-ai journey ([#29](https://github.com/AntelopeJS/dms-assistant/pull/29))

### 🤖 CI

- Run the node and test jobs on Windows ([#18](https://github.com/AntelopeJS/dms-assistant/pull/18))
- Gate the frontend-vue vitest suite on windows-latest ([#38](https://github.com/AntelopeJS/dms-assistant/pull/38))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.10.1

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.10.0...v0.10.1)

### 🔥 Performance

- **sidecar:** Share the module cache across vitest files ([#192](https://github.com/AntelopeJS/dms-ai/pull/192))
- **ci:** Run the typecheck and lint parts concurrently ([#197](https://github.com/AntelopeJS/dms-ai/pull/197))
- **verify:** Prove the idle shutdown on a 20 s timeout instead of waiting 15 minutes ([#196](https://github.com/AntelopeJS/dms-ai/pull/196))

### 🩹 Fixes

- **verify:** Refresh the playground lockfiles and check them in lint ([#194](https://github.com/AntelopeJS/dms-ai/pull/194))
- **verify:** Plan and start the verify run against origin/main ([#193](https://github.com/AntelopeJS/dms-ai/pull/193))
- **verify:** Map every user-facing file to the journeys that reach it ([#195](https://github.com/AntelopeJS/dms-ai/pull/195))
- **mcp:** Write .mcp.json in the projects' format ([#198](https://github.com/AntelopeJS/dms-ai/pull/198))
- **skills:** Mark the later of two same-named skills of one module as shadowed ([#202](https://github.com/AntelopeJS/dms-ai/pull/202))
- **sidecar:** Validate each stored conversation and change set on load ([#200](https://github.com/AntelopeJS/dms-ai/pull/200))
- **activity:** Export up to 10,000 rows past the list page cap ([#206](https://github.com/AntelopeJS/dms-ai/pull/206))
- **overview:** Show the share on the Approved by you and Undone cards ([#207](https://github.com/AntelopeJS/dms-ai/pull/207))

### 📖 Documentation

- **readme:** Link back to AntelopeJS DMS ([#203](https://github.com/AntelopeJS/dms-ai/pull/203))
- Name the dms-page-design skill in the README and the Skills page ([#201](https://github.com/AntelopeJS/dms-ai/pull/201))
- **readme:** Open with the AntelopeJS DMS module kit ([#205](https://github.com/AntelopeJS/dms-ai/pull/205))

### 📦 Build

- **deps:** Bump @antelopejs/dms to 0.18.2 and drop verify publish ([#204](https://github.com/AntelopeJS/dms-ai/pull/204))

### ✅ Tests

- **sidecar:** Flush change sets before tests remove their folders ([#199](https://github.com/AntelopeJS/dms-ai/pull/199))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.10.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.9.2...v0.10.0)

### 🚀 Enhancements

- **mcp:** Serve the assistant's tools to Claude Code sessions outside the chat ([#184](https://github.com/AntelopeJS/dms-ai/pull/184))
- **frontend:** Animate the header launcher by the assistant's state ([#186](https://github.com/AntelopeJS/dms-ai/pull/186))
- **skills:** Add the verify-dms-ai verification skill ([#167](https://github.com/AntelopeJS/dms-ai/pull/167))

### 🩹 Fixes

- **mcp:** Name the MCP tools in snake_case with a readable title ([#188](https://github.com/AntelopeJS/dms-ai/pull/188))

### 📦 Build

- **deps:** Bump @antelopejs packages to the 2026-11-06 releases ([#191](https://github.com/AntelopeJS/dms-ai/pull/191))

### 🏡 Chore

- Remove the .amp directory ([#183](https://github.com/AntelopeJS/dms-ai/pull/183))
- **verify:** Remove seeded runs from the verification skill ([#187](https://github.com/AntelopeJS/dms-ai/pull/187))
- **ci:** Remove the weekly mutation caller ([#189](https://github.com/AntelopeJS/dms-ai/pull/189))

### 🤖 CI

- Call ci-node.yml@v1 ([#190](https://github.com/AntelopeJS/dms-ai/pull/190))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.9.2

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.9.1...v0.9.2)

### 📖 Documentation

- **changelog:** Upgrade notes of dms-ai 0.9.1 ([#165](https://github.com/AntelopeJS/dms-ai/pull/165))
- **readme:** Show the assistant at work in a GIF ([86a5a4e](https://github.com/AntelopeJS/dms-ai/commit/86a5a4e))

### 🏡 Chore

- Land the cleanup campaign on main ([#182](https://github.com/AntelopeJS/dms-ai/pull/182))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.9.1

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.9.0...v0.9.1)

### Upgrade notes

- **Codex users:** the sidecar now pins `@openai/codex` `0.166.0` (was `0.154.0`) and refuses any other version. Run `pnpm add @openai/codex@0.166.0` ([#156](https://github.com/AntelopeJS/dms-ai/pull/156)).
- **Full auto is gone.** The approval modes are now the agents' own: Ask first, Auto review (Claude Code only), Accept edits and Plan only. Ask first and Accept edits now ask before every command, read-only ones included ([#155](https://github.com/AntelopeJS/dms-ai/pull/155)).
- **Claude Code starts on Auto review,** including existing installs whose saved mode is the old Ask first default. Pick Ask first again in Settings to keep it ([#151](https://github.com/AntelopeJS/dms-ai/pull/151), [#152](https://github.com/AntelopeJS/dms-ai/pull/152)).
- **With Codex, Accept edits works as Ask first:** every file edit and every command that writes asks ([#156](https://github.com/AntelopeJS/dms-ai/pull/156)).
- **Secret files:** the assistant can no longer read `.env` files, and the variables they set are removed from its environment, including harmless ones such as `LOG_LEVEL` ([#153](https://github.com/AntelopeJS/dms-ai/pull/153), [#156](https://github.com/AntelopeJS/dms-ai/pull/156)).
- **Mapping a database again** asks before it removes a page, and needs `@antelopejs/dms-builder` `0.9.1` with `@antelopejs/interface-dms-builder` `>=0.3.1`. An older Builder makes the tool refuse with an update message ([#154](https://github.com/AntelopeJS/dms-ai/pull/154), [#164](https://github.com/AntelopeJS/dms-ai/pull/164)).

### 🚀 Enhancements

- **modes:** Default Claude Code to Auto review and keep Codex on Ask first ([#151](https://github.com/AntelopeJS/dms-ai/pull/151))
- Make the approval modes the agents' own, with the guard on top ([#155](https://github.com/AntelopeJS/dms-ai/pull/155))
- **sidecar:** Start existing installs on Auto review ([#152](https://github.com/AntelopeJS/dms-ai/pull/152))

### 🩹 Fixes

- **chat:** Keep the chat scrolled to the newest message while following ([#149](https://github.com/AntelopeJS/dms-ai/pull/149))
- **sidecar:** Keep project secrets from the agent ([#153](https://github.com/AntelopeJS/dms-ai/pull/153))
- **sidecar:** Hide .env from Codex and ask before its dependency and hook edits ([#156](https://github.com/AntelopeJS/dms-ai/pull/156))
- **sidecar:** Let Codex run dms-ai's own MCP tools ([#159](https://github.com/AntelopeJS/dms-ai/pull/159))
- **sidecar:** Ask before BuilderMapResources removes a page ([#154](https://github.com/AntelopeJS/dms-ai/pull/154))
- **deps:** Require the builder interface that previews page removals ([#164](https://github.com/AntelopeJS/dms-ai/pull/164))

### 💅 Refactors

- **lifecycle:** Collect skill sources through @antelopejs/agent-skills ([#148](https://github.com/AntelopeJS/dms-ai/pull/148))

### 📖 Documentation

- **github:** Send questions and ideas to Discord ([#150](https://github.com/AntelopeJS/dms-ai/pull/150))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.9.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.8.0...v0.9.0)

### 🚀 Enhancements

- **sidecar:** List empty and failed data blocks in the NavigateToPage result ([#128](https://github.com/AntelopeJS/dms-ai/pull/128))
- **sidecar:** Let the assistant compare periods and preview a query ([#127](https://github.com/AntelopeJS/dms-ai/pull/127))
- **skills:** Plan analytics pages from the data with a dms-page-design skill ([#130](https://github.com/AntelopeJS/dms-ai/pull/130))
- **sidecar:** Let the assistant set displays, views and footer figures on table pages ([#134](https://github.com/AntelopeJS/dms-ai/pull/134))
- **sidecar:** Add BuilderComposePage to build or extend a whole page in one call ([#138](https://github.com/AntelopeJS/dms-ai/pull/138))
- **sidecar:** Latest Claude Code and Agent SDK, model fallback, freshness checks ([#139](https://github.com/AntelopeJS/dms-ai/pull/139))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.8.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.7.0...v0.8.0)

### 🩹 Fixes

- **sidecar:** Let the assistant choose how a query's answer is arranged ([#129](https://github.com/AntelopeJS/dms-ai/pull/129))
- **skills:** Read a loaded module's skills from the copy that runs ([#140](https://github.com/AntelopeJS/dms-ai/pull/140))
- **frontend:** Use the core API error presenter ([#142](https://github.com/AntelopeJS/dms-ai/pull/142))

### 💅 Refactors

- Clear the residual ratchet findings ([#109](https://github.com/AntelopeJS/dms-ai/pull/109))
- **amp:** Narrow the forwarded location header with a JSDoc type guard ([#112](https://github.com/AntelopeJS/dms-ai/pull/112))

### 📖 Documentation

- **readme:** Link the DMS and fix the renderer range ([#131](https://github.com/AntelopeJS/dms-ai/pull/131))
- **readme:** Use one Discord invite ([#125](https://github.com/AntelopeJS/dms-ai/pull/125))
- Name DMS 0.11 and renderer 0.9, and ignore the playground's frontend build ([#92](https://github.com/AntelopeJS/dms-ai/pull/92))

### 📦 Build

- **deps:** Bump @antelopejs/tooling-configs to 0.2.17 ([#113](https://github.com/AntelopeJS/dms-ai/pull/113))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.7.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.6.1...v0.7.0)

### 🚀 Enhancements

- **skills:** Connect and map MongoDB and RethinkDB databases ([#96](https://github.com/AntelopeJS/dms-ai/pull/96))
- **frontend:** Enforce the backend boundary in production builds ([#103](https://github.com/AntelopeJS/dms-ai/pull/103))
- **frontend:** A public entry to start a conversation ([#107](https://github.com/AntelopeJS/dms-ai/pull/107))

### 🩹 Fixes

- **builder:** The approval card reads the Builder's unified config diff, and a tables module records its connection ([#95](https://github.com/AntelopeJS/dms-ai/pull/95))

### 💅 Refactors

- **test:** Bring the test-rule ceilings to zero ([#99](https://github.com/AntelopeJS/dms-ai/pull/99))
- Replace comments with TSDoc or delete them ([#100](https://github.com/AntelopeJS/dms-ai/pull/100))
- Replace type assertions and unknown contracts with guards, schemas and owner types ([#101](https://github.com/AntelopeJS/dms-ai/pull/101))
- **frontend:** Split ChatView and the panel-states tests under the size ceiling ([#102](https://github.com/AntelopeJS/dms-ai/pull/102))

### 📖 Documentation

- **changelog:** Upgrade notes of dms-ai 0.6.1 ([#91](https://github.com/AntelopeJS/dms-ai/pull/91))

### 📦 Build

- Adopt the AntelopeJS guardrail pack ([#93](https://github.com/AntelopeJS/dms-ai/pull/93))
- Upgrade the guardrail pack to 0.2.11 ([#98](https://github.com/AntelopeJS/dms-ai/pull/98))

### 🏡 Chore

- Configure Renovate with the shared preset ([#94](https://github.com/AntelopeJS/dms-ai/pull/94))

### ✅ Tests

- **skills:** Add eval cases for dms-ai skills ([#97](https://github.com/AntelopeJS/dms-ai/pull/97))

### ❤️ Contributors

- Thomas ([@Thomasims](http://github.com/Thomasims))
- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.6.1

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.6.0...v0.6.1)

### Upgrade notes

- Runs on `@antelopejs/dms` `>=0.11.0 <1.0.0`, `@antelopejs/interface-dms` `>=0.9.0`, `@antelopejs/interface-data-api` `>=0.4.0`, `@antelopejs/interface-database-decorators` `>=0.1.10` and `@antelopejs/interface-database` `>=0.1.11` ([#90](https://github.com/AntelopeJS/dms-ai/pull/90)).
- **Upgrade together with the DMS:** the frontend layer now requires `@antelopejs/dms-frontend` `>=0.9.0 <0.10.0` (was `<0.9.0`). A project still on dms-frontend 0.8 or dms 0.10 must stay on dms-ai 0.6.0; upgrade dms 0.11, dms-frontend 0.9 and `@antelopejs/api` ≥ 1.5.0 with it.
- The playground runs on api 1.5, mongodb 1.5 and file-storage-local 0.1.13.

### 🚀 Enhancements

- **settings:** Offer the module default on every settings field ([#89](https://github.com/AntelopeJS/dms-ai/pull/89))

### 📖 Documentation

- **changelog:** Upgrade notes of dms-ai 0.6.0 ([#88](https://github.com/AntelopeJS/dms-ai/pull/88))

### 📦 Build

- **deps:** Run on dms 0.11, interface-dms 0.9 and dms-frontend 0.9 ([#90](https://github.com/AntelopeJS/dms-ai/pull/90))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.6.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.5.0...v0.6.0)

### Upgrade notes

- Runs on `@antelopejs/dms` 0.10 (`@antelopejs/interface-dms >=0.8.0`).
- Block and permission ids: the Overview's period selector moved into a page toolbar, from `overview.period` to `overview.toolbar` + `overview.toolbar.period`; the Activity page's selector is `activity.toolbar.period`. A custom role that granted `overview.period` must be granted the new ids again ([#80](https://github.com/AntelopeJS/dms-ai/pull/80)).

### 🚀 Enhancements

- **frontend:** The frontend registration as a pure function, declared as dmsFrontend ([#86](https://github.com/AntelopeJS/dms-ai/pull/86))
- **pages:** Open Overview and Activity with the DMS page toolbar ([#80](https://github.com/AntelopeJS/dms-ai/pull/80))

### 🩹 Fixes

- **panel:** Match the assistant panel header to the DMS header height ([#85](https://github.com/AntelopeJS/dms-ai/pull/85))
- **ai:** Wide skill reading drawer with reflowed SKILL.md ([#83](https://github.com/AntelopeJS/dms-ai/pull/83))

### 📦 Build

- Run on @antelopejs/dms 0.10 and @antelopejs/dms-frontend 0.8 ([#87](https://github.com/AntelopeJS/dms-ai/pull/87))

### ❤️ Contributors

- Maxime Westhoven ([@mwesto](http://github.com/mwesto))
- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.5.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.4.1...v0.5.0)

### 🚀 Enhancements

- **codex:** ⚠️  Run Codex on a ChatGPT sign-in instead of OPENAI_API_KEY ([#81](https://github.com/AntelopeJS/dms-ai/pull/81))
- Settle and generate the Builder's mapping of an external database ([#71](https://github.com/AntelopeJS/dms-ai/pull/71))

### 🩹 Fixes

- **lint:** Clear the oxlint warnings that fail CI ([#82](https://github.com/AntelopeJS/dms-ai/pull/82))
- **frontend:** Run on @antelopejs/dms-frontend 0.7 ([#84](https://github.com/AntelopeJS/dms-ai/pull/84))

### 📖 Documentation

- Clarify learning paths and illustrate real outcomes ([#79](https://github.com/AntelopeJS/dms-ai/pull/79))

#### ⚠️ Breaking Changes

- **codex:** ⚠️  Run Codex on a ChatGPT sign-in instead of OPENAI_API_KEY ([#81](https://github.com/AntelopeJS/dms-ai/pull/81))

### ❤️ Contributors

- Thomas 
- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.4.1

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.4.0...v0.4.1)

### 🩹 Fixes

- **ai:** Wait for session scope before probing after login ([#78](https://github.com/AntelopeJS/dms-ai/pull/78))

### 📦 Build

- Unify backend frontend and sidecar installation ([#76](https://github.com/AntelopeJS/dms-ai/pull/76))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.4.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.3.0...v0.4.0)

### 🚀 Enhancements

- **chat:** Show block previews as attachments with a PreviewBlocks tool ([#68](https://github.com/AntelopeJS/dms-ai/pull/68))
- **skills:** Load the skills of the project root's dependencies ([#73](https://github.com/AntelopeJS/dms-ai/pull/73))

### 📖 Documentation

- Add user guide and module skill ([#69](https://github.com/AntelopeJS/dms-ai/pull/69))
- Streamline agent guidance ([#74](https://github.com/AntelopeJS/dms-ai/pull/74))
- Make dense guide sections easier to scan ([#75](https://github.com/AntelopeJS/dms-ai/pull/75))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.2.1...v0.3.0)

### 🚀 Enhancements

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#72](https://github.com/AntelopeJS/dms-ai/pull/72))

#### ⚠️ Breaking Changes

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#72](https://github.com/AntelopeJS/dms-ai/pull/72))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.1

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.2.0...v0.2.1)

### 🩹 Fixes

- **changes:** Name change set ids with scoped {{row.X}} tokens ([#67](https://github.com/AntelopeJS/dms-ai/pull/67))

### 💅 Refactors

- **skills:** Drop tableDisplay from the skills catalogue ([#65](https://github.com/AntelopeJS/dms-ai/pull/65))

### 🤖 CI

- Speed up pipeline ([#66](https://github.com/AntelopeJS/dms-ai/pull/66))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.1.6...v0.2.0)

### 🚀 Enhancements

- ⚠️  Port dms-ai to the v2 DMS design ([#62](https://github.com/AntelopeJS/dms-ai/pull/62))

#### ⚠️ Breaking Changes

- ⚠️  Port dms-ai to the v2 DMS design ([#62](https://github.com/AntelopeJS/dms-ai/pull/62))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.6

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.1.5...v0.1.6)

### 🩹 Fixes

- Stop the sidecar with the project instead of adopting it across runs ([#60](https://github.com/AntelopeJS/dms-ai/pull/60))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.5

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.1.4...v0.1.5)

### 🚀 Enhancements

- Make the chat a native component of the dashboard ([#37](https://github.com/AntelopeJS/dms-ai/pull/37))

### 🩹 Fixes

- Keep an unchanged sidecar and record turns cut by a restart ([#52](https://github.com/AntelopeJS/dms-ai/pull/52))
- **sidecar:** Release a failed codex start, reap orphan homes and refuse sessions on shutdown ([#53](https://github.com/AntelopeJS/dms-ai/pull/53))
- **sidecar:** Stop the codex app-server's whole process group on POSIX ([#54](https://github.com/AntelopeJS/dms-ai/pull/54))
- Send the page title and resolve the page file for the host context ([#56](https://github.com/AntelopeJS/dms-ai/pull/56))

### 💅 Refactors

- Call the chat `chat` and finish the cms-ai renames ([#55](https://github.com/AntelopeJS/dms-ai/pull/55))

### 🏡 Chore

- **playground:** Open module source ranges ([#51](https://github.com/AntelopeJS/dms-ai/pull/51))
- Deprecate the hostOrigin config option ([#57](https://github.com/AntelopeJS/dms-ai/pull/57))
- **frontend-vue:** Check formatting with Prettier in lint ([5700ed9](https://github.com/AntelopeJS/dms-ai/commit/5700ed9))

### 🎨 Styles

- **frontend-vue:** Format with Prettier ([23d04ae](https://github.com/AntelopeJS/dms-ai/commit/23d04ae))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.1.4

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.1.3...v0.1.4)

### 🩹 Fixes

- **settings:** Drop the display-only Model field and the Claude-only wording ([#50](https://github.com/AntelopeJS/dms-ai/pull/50))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.3

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.1.2...v0.1.3)

### 🚀 Enhancements

- Reach the sidecar from any browser through the DMS ([#36](https://github.com/AntelopeJS/dms-ai/pull/36))
- **frontend-vue:** Declare the @antelopejs/dms-frontend releases the layer supports ([#47](https://github.com/AntelopeJS/dms-ai/pull/47))

### 🩹 Fixes

- **deps:** Accept compatible 0.x versions of the interface packages ([#28](https://github.com/AntelopeJS/dms-ai/pull/28))
- **sidecar:** Hold safe mode in every permission mode ([#35](https://github.com/AntelopeJS/dms-ai/pull/35))
- Never leave the chat spinning, and show what a long turn is doing ([#29](https://github.com/AntelopeJS/dms-ai/pull/29))
- **sidecar:** Make shutdown wait for codex app-servers to exit ([#42](https://github.com/AntelopeJS/dms-ai/pull/42))

### 🏡 Chore

- **playground:** Move to @antelopejs/dms-frontend 0.3.2 ([#27](https://github.com/AntelopeJS/dms-ai/pull/27))
- **lint:** Check @antelopejs/interface-* ranges ([#49](https://github.com/AntelopeJS/dms-ai/pull/49))

### ❤️ Contributors

- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))
- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.2

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.1.1...v0.1.2)

### 🩹 Fixes

- **sidecar:** Stop recognising the private package scope ([#23](https://github.com/AntelopeJS/dms-ai/pull/23))
- **deps:** Accept @antelopejs/interface-api 0.0.14 and later 0.x ([#25](https://github.com/AntelopeJS/dms-ai/pull/25))

### 💅 Refactors

- **build:** Merge tsconfig.build.json into tsconfig.json ([#20](https://github.com/AntelopeJS/dms-ai/pull/20))

### 📖 Documentation

- Summarise the 0.1.1 prerelease line in the stable entry ([#18](https://github.com/AntelopeJS/dms-ai/pull/18))

### 🤖 CI

- **release:** Release next from a dedicated branch and restore requireCommits ([#21](https://github.com/AntelopeJS/dms-ai/pull/21))
- **release:** Reference the shared release workflows through v1 ([#22](https://github.com/AntelopeJS/dms-ai/pull/22))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.1

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.1.1-next.0...v0.1.1)

This release promotes the `0.1.1-next` line to stable. It carries everything published in `v0.1.1-next.0`, summarised here and listed in the section below.

### 🚀 Enhancements

- **config:** Let the project tell the sidecar where the backend is: `backendUrl` and `hostOrigin` become optional module config keys, and the launcher now passes them to the sidecar as `--backend-url` and `--host-origin`. The sidecar already parsed both flags but never received them, so it always fell back to `http://localhost:5010` whatever port the api actually bound. With the api module's published `${@api.API_LOCAL_BASE_URL}` as `backendUrl`, the sidecar follows the reserved port. Left unset, the sidecar keeps its standalone defaults, which now live in one place, and the frontend's unused `5010` probe constant is gone ([#16](https://github.com/AntelopeJS/dms-ai/pull/16))

### 🏡 Chore

- Unpin the AntelopeJS prereleases for the stable set ([#17](https://github.com/AntelopeJS/dms-ai/pull/17))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.1-next.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.1.0...v0.1.1-next.0)

### 🚀 Enhancements

- **config:** Let the project tell the sidecar where the backend is ([#16](https://github.com/AntelopeJS/dms-ai/pull/16))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.0

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.0.6...v0.1.0)

### 🚀 Enhancements

- **ai:** ⚠️  Make the agent provider interchangeable and add Codex ([#14](https://github.com/AntelopeJS/dms-ai/pull/14))

### 🩹 Fixes

- **codex:** Close the follow-ups left by the provider seam ([#15](https://github.com/AntelopeJS/dms-ai/pull/15))

#### ⚠️ Breaking Changes

- **ai:** ⚠️  Make the agent provider interchangeable and add Codex ([#14](https://github.com/AntelopeJS/dms-ai/pull/14))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Glastis ([@Glastis](http://github.com/Glastis))

## v0.0.6

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.0.5...v0.0.6)

### 🩹 Fixes

- **playground:** Build sidecar before startup ([#11](https://github.com/AntelopeJS/dms-ai/pull/11))
- **playground:** Use dms frontend 0.2.1 ([#12](https://github.com/AntelopeJS/dms-ai/pull/12))
- **frontend:** Register the launcher after a client-side sign-in ([#13](https://github.com/AntelopeJS/dms-ai/pull/13))

### 🏡 Chore

- **playground:** Migrate to ajs dms CLI ([#9](https://github.com/AntelopeJS/dms-ai/pull/9))
- Add orb playground setup ([f235f4d](https://github.com/AntelopeJS/dms-ai/commit/f235f4d))
- Add orb playground setup" ([2ec27ff](https://github.com/AntelopeJS/dms-ai/commit/2ec27ff))
- Add orb playground setup ([#10](https://github.com/AntelopeJS/dms-ai/pull/10))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.5

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.0.4...v0.0.5)

### 💅 Refactors

- **frontend:** Import the SDK through #dms/frontend-module ([#8](https://github.com/AntelopeJS/dms-ai/pull/8))

### 🏡 Chore

- Require @antelopejs/core 1.7 ([#6](https://github.com/AntelopeJS/dms-ai/pull/6))
- Align community files with the organization defaults ([#7](https://github.com/AntelopeJS/dms-ai/pull/7))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.4

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.0.3...v0.0.4)

## v0.0.3

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.0.2...v0.0.3)

### 🩹 Fixes

- **deps:** Move to zod 4 to satisfy the agent SDK peer ([#3](https://github.com/AntelopeJS/dms-ai/pull/3))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.2

[compare changes](https://github.com/AntelopeJS/dms-ai/compare/v0.0.1...v0.0.2)

### 🏡 Chore

- Regenerate lockfiles against the published DMS packages ([#1](https://github.com/AntelopeJS/dms-ai/pull/1))
- **release:** Skip the npm auth pre-flight for trusted publishing ([#2](https://github.com/AntelopeJS/dms-ai/pull/2))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

