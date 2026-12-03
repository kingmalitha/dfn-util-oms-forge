# OMS Forge — Implemented work

Moved out of `PLAN.md` on 2026-11-14. This file records what is built. The scope, stack and remaining roadmap are in `PLAN.md`.
"Awaiting try-out" means `pnpm build` (and `cargo check` where relevant) pass, but the user has not yet exercised it in the app.

## v1 (2026-11-14)

- [x] Tier chain with stop-on-failure and a "continue on failure" toggle
- [x] Build modes, configurable in Settings → Build commands:
  - base goals `clean install`
  - modes: Fast `-DskipTests`, Unit, IT `-PIntegrationTestL1`
  - an Offline `-o` toggle
  - Custom args
  - a live command preview
  - always `-B`
- [x] Tier selection: all, from a given tier, or a single tier
- [x] JDK registry: named JDKs in Settings, each profile picks one, `java -version` is validated, and the header shows a JDK badge
- [x] Per-tier absolute folder, label and extra args, chosen with folder pickers. Profiles are add/delete/activate.
- [x] Live log viewer:
  - virtualized, with batched updates
  - ERROR/WARN highlighting, search, jump to first error, follow/auto-scroll
  - per-tier tabs
  - maximize
- [x] Raw-byte output decoding, UTF-8 with a cp1252 fallback. A stream error never fails a tier; only the exit code does.
- [x] Cancel via `taskkill /T /F`
- [x] Run summary per tier: status, duration, reason, folder path (with copy), and the resolved commands (collapsible)
- [x] Failed-test digest: surefire/failsafe XML, plus "copy rerun" (`cd /d "<tier>" && mvn -pl X ... -Dtest=C#m`)
- [x] Crash collector: detects a forked VM crash and copies `hs_err`/`dumpstream`/`dump` files into `runs/<ts>/crash/<tier>/`
- [x] Run persistence: `runs/<ts>/run.json` (with digest and crash files), `run.log`, and `<tier>.log`
- [x] Rebrand to OMS Forge, with logo, icons and installers

## App shell and navigation

- [x] VS Code-style icon sidebar (`Sidebar.tsx`) with labels under the icons and an active tile. Pages: **Build** (Ctrl+1), **Tests** (Ctrl+2),
  **History** (Ctrl+3), **Release** (Ctrl+4), **Notes** (Ctrl+5, "Release notes"), **Artifacts** (Ctrl+6, label "ARTIFACT"), **Apps** (Ctrl+7, formerly Integrations),
  **Trace** (Ctrl+8, see Trace v1 below), **Settings** (Ctrl+9, pinned at the bottom). Pages can be switched during a run.
- [x] One merged top bar: logo cell, WORKSPACE profile dropdown (disabled while running), JDK badge, command palette search button, window controls.
  The git check is a command palette entry ("GIT check").
- [x] Badges: a pulsing dot on Build while a run is active; a red dot on Tests when the latest run has failed tests or a VM crash.
- [x] Only actions that conflict with a run are disabled: starting tests, History "Rerun same", the profile dropdown.
- [x] **Tests page** (`TestsPage.tsx`):
  - "Failed tests": the latest run's digest per tier, with Run, Copy rerun and the VM crash notice.
  - "Run a test": inline form (tier, module, Unit/IT, class or `Class#method` with autocomplete).
  - "Test classes": pick tier and module (and Unit/IT), filter the classes found under `src/test/java`, Run per class. Loaded lazily, list capped at 200.
  - A live LogViewer sharing the Build page's log store, so a test run streams here. It has the maximize feature.
  - All runs use the same `attemptStart`/`runTest` path (pre-run gate, history, notifications).
- [x] The Build page has no test digest or "Run test" button; a "N failed tests · View in Tests" line links to the Tests page, and the log fills the freed height.
- [x] Command palette, Ctrl+K (`CommandPalette.tsx` on shadcn `command`/cmdk; navigation, run, git, workspace, tests, log and misc groups;
  runs go through `attemptStart`; lazy test-class search; the palette's "Go to MCP" deep-links to the MCP detail).
- [x] Build-time trends chart (`BuildTrendChart.tsx`, hand-rolled SVG at the top of History; stacked per-tier bars plus a total line;
  filters profile, mode, last N and only-passed; hover tooltip, click opens the run).
- [x] Test-result charts (`TestCharts.tsx`, hand-rolled divs): `TestTierBars` (stacked passed/failed/errors/skipped per tier, counts beside, "no test reports" for empty tiers)
  and `TestModuleBars` (ranked per module, top 10 / show all, ALL + tier tabs). Clicking a failed/errors segment or a module row filters the failed-test list
  (`TestDigest` `filter` prop with a clearable "Filtered:" chip). Shown on Tests (latest run) and History run detail; a compact tier chart sits under the Build run result line.
  Data: `ReportDigest.modules` (`ModuleStat`: module, tests, failures, errors, skipped, timeMs?) stored per tier in run.json; older runs have none and show "No module breakdown for this run".

## Phase A: daily-driver basics (A1, A2 done; A3 deferred, see PLAN.md)

**A1. Notification on finish**
- When a run ends, a desktop notification is sent, e.g. "OMS Forge: FAILED at COUNTRY, 4m 12s" or "PASSED: CORE → CUSTOM, 9m 03s".
  Sent only when the window is not focused. A setting `notifyOnFinish` (default on) turns it off.
- Uses `@tauri-apps/plugin-notification` (`notification:default`). `src/lib/notify.ts`, one call in `useBuild` when the run ends.
- **Themed popup** (awaiting try-out): setting `notifications.style` (`themed` default, `windows` = the plugin toast, `off`). `themed` opens a small
  borderless always-on-top window (label `notify`, `index.html?view=notify`, `NotifyView`, `src/lib/notifyWindow.ts`) at the
  bottom right of the main window's monitor; auto-closes after 8 s (paused on hover); click focuses the main window.
  `notify({ body, kind })`: kind sets the accent bar. Capability `notify.json` covers the popup window.

**A2. Run history**
- `src/lib/history.ts`: `listRuns()` reads `runs/*/run.json`, newest first, cap about 200. A run.json still marked `running` at startup is shown as "Interrupted".
- History view: a table with time, profile, mode, selection, status per tier (status dots), total duration and JDK.
  Clicking a row opens the run detail: LogViewer (loading `<tier>.log` from disk), TestDigest (from `run.json`) and the crash files.
- Actions: **Rerun same** (loads the run's profile, mode, selection and custom args and starts it, after confirmation), **Copy folder path**, **Delete run**
  (removes the folder under `$APPDATA`).
- Retention setting `keepRuns` (default 50). Older run folders are pruned at startup.

## Phase B: Git and version awareness

**B1. Version model (per profile, brokerage-neutral)**
- Profile setting `versionCheck`: `ownVersion` (default `project/version`), `parentRef` (default `project/parent/version`, plus `project/parent/artifactId`), `enabled` (default on).
- `src/lib/pom.ts`: parses the root POM with DOMParser, resolves `${prop}` recursively (own `<properties>` plus those inherited from the lower tier's
  root POM, following the parent chain), flags unresolved properties. Output per tier: `{groupId, artifactId, version, parent?: {artifactId, version}, file, line}`.
- `src/lib/versions.ts`, `checkVersions(profile, selection)`:
  - **Source mismatch:** the upper tier's parent version ≠ the lower tier's resolved own version (only where both tiers are in the run).
  - **Missing in ~/.m2:** the lower tier is not in the run and the upper tier's parent version is not installed
    (`~/.m2/repository/<groupId path>/<artifactId>/<version>/<artifactId>-<version>.pom`; the `.m2` path is a setting, default `%USERPROFILE%\.m2\repository`).
  - **Stale install (warning):** the lower tier's installed POM is older than its last source commit, or than the `pom.xml` mtime.

**B2. Pre-run popup**
- On Run, `checkVersions` runs first. On an error a modal dialog shows, per issue: the link (e.g. `COUNTRY → CORE`), expected and found, file and line, and a suggested fix
  (set the parent version, or "Run from CORE" / install CORE first for a missing `.m2` artifact).
- Buttons: **Copy fix**, **Open file** (copies the path), **Run anyway**, **Cancel**.
- The tool never edits POMs (user decision, 2026-11-14). Only error-severity issues (source mismatch, missing in `.m2`) open the popup; warnings never block and are listed after the errors.

**B3. Git status per tier**
- `src/lib/git.ts`, read-only: branch, dirty state (tracked vs untracked, `status --porcelain`), ahead/behind the base branch (`rev-list --left-right --count`, cached refs, **no fetch**), HEAD short hash and date.
- Profile setting `baseBranch` (SFC default `development_sfc`) with an optional per-tier override.
- Tier cards show the branch, dirty count and ahead/behind, refreshed on focus and after a run. Compact cards: elapsed time inline next to the status badge.
- **GIT CHECK button** on the dashboard: git status for all tiers plus version checks for the current selection, then a details popup (per-tier branch, counts, HEAD; the version chain; all issues with Copy fix buttons).
- JIRA/ticket mismatch warning removed by user decision (`ticketPattern` is ignored).

**Git gate (Settings > Git)**
- Every git command is a registered action in `lib/gitCommands.ts` and runs only through `runGitAction`. Settings > Git lists them (READ/WRITE, used by) with an Allowed switch;
  a blocked action throws and callers show it as a note.
- `checkout` (Switch branch) is the one git write: blocked by default, scoped capability `git-checkout` (`checkout <branch>` only).
- **Release-branch checkout** (awaiting try-out): Create release offers "Switch to <branch>" for a tier on the wrong branch (MAIN and HOTFIX); it checks for tracked changes and
  a local target branch first, then asks for confirmation.

## Phase P: build performance (P1 to P6, awaiting try-out)

All options are opt-in. With defaults the commands are identical to before: no `MAVEN_OPTS`, no `-T`, no `-pl`, clean on.
- **P1:** `-pl !A,!B` is passed as two args (`-pl`, `!A,!B`) using the module directory names from `<modules>`. Per-tier `skipModules` is edited in Settings → Performance
  (checkbox list read from the tier's root pom, profile `<profiles>` modules ignored). The run screen has the "Skip packaging" switch (per run, not persisted,
  disabled when no skip modules are set). The SFC seed is applied only to the profile with id `sfc`, and only when the field is missing.
- **P2:** `mavenOpts` goes into the process env as `MAVEN_OPTS` (only when non-empty; not used for `java -version`).
- **P3:** per-tier `threads` (off, 2, 4, 1C) adds `-T n`; labelled experimental.
- **P4:** per-mode `clean` (default true) in Settings → Build commands; off drops `clean` from the base goals (Custom mode always keeps the base goals as they are).
- **P5:** `src/lib/reactor.ts` parses the Reactor Summary into `tiers[].modules` in run.json (name, status, seconds). History detail has a "Module times" panel per tier with deltas.
  The tier cards show "last 2m 39s". "Comparable" means same profile, same mode and the same tier command. Runs also record `skipPackaging`.
- **P6:** no plugin added (no Rust or capability change). The CPU count is detected; RAM is typed by the user (`ramGb`, used for the MAVEN_OPTS suggestion buttons).

## Phase C: faster builds (C1, C2 done, awaiting try-out)

**C1. Module-level runs**
- Run screen: a "Modules" row with a compact `CORE: All` button per selected tier (`ModuleSelect`) opening a checklist of the tier's root pom `<modules>` (`readModules`).
  Per run, not saved; "Also make" (`-am`) is on by default.
- Picked modules give `-pl A,B -am` for that tier. They replace Skip packaging for that tier, so only one `-pl` is emitted (`perfArgsFor` in `maven.ts`).
  `-am` resolves inside the tier only; lower tiers still come from `~/.m2`.
- run.json records `modules` and `alsoMake`; History "Rerun same" restores them. Switching profile clears the selection.

**C2. Single test runner**
- `reports.ts` `testArgs()` is the one source of the test command: `-B -pl <module> test [-o] [tier extraArgs] -Dtest=Class#method -DfailIfNoTests=false`
  (IT: `verify <IT mode args> ... -Dit.test=...`). "Copy rerun" uses it too.
- Run-a-test form (Tests page) and a "Run" button per failed test in TestDigest (live Tests page only).
- `RunOptions.argsOverride` (per tier) replaces the built args. Runs as a single-tier run, mode `test`, with the normal log, history, digest, notification and version gate.
  History records `argsOverride`; Rerun same replays it. IT args come from the first build mode whose args look like an IT profile.

C3 (offline fallback) and C4 (automatic smart build from `git diff`) were removed by user decision.

**Smart build suggestion** (awaiting try-out; a suggestion only, never automatic)
- `SmartBuildPanel.tsx` card on the Build page, logic in `lib/smartBuild.ts`.
- Per tier: changed files = `git diff --name-only <HEAD of the last successful full build> HEAD` (read-only gate action `diff-names`, capability `git-diff-names`) plus
  uncommitted tracked files (`status --porcelain`). Each tier result in run.json now stores `head` (full HEAD when the tier build started). Test-only runs, module-limited
  runs and a different tier path never count as a baseline; no baseline or a git failure = UNKNOWN (suggested).
- Files map to root `<modules>` entries by path prefix; files outside all modules (root pom) mean the whole tier.
- Downstream rule: the first changed/unknown tier and every tier above it are suggested. Apply preselects the tier selection; the switch "Also pick changed modules"
  also fills the module picker (-pl, -am), off by default.

## Phase R: release build (implemented, not yet exercised end to end)

**Status and deviations from the original spec** (`pnpm build` and `cargo check` pass; awaiting try-out)
- Release record and evidence live in `releases/<version>-<ts>/` (`release.json`, `evidence-<id>.pdf|docx`, `logs/`), not in `runs/`.
  Each step is a normal run folder in `runs/` tagged with `release` in run.json; History hides those and lists the release as one expandable row.
- Evidence is a PDF (jspdf) and/or Word (docx) document generated in TypeScript. The result blocks (Results / Tests run, Reactor Summary, BUILD, Total time) come from the step log,
  and the full step logs are copied. No surefire XML copy and no zip.
- Steps run with exact args via `argsOverride` (`releaseArgs`: clean forced on, no `-pl`, no `-T`; tier extra args and offline kept).
- Free disk space is not checked (the webview cannot read it without a new shell permission).
- "Package anyway" needs an artifact whose mtime is after the release started. An existing file at the destination is never overwritten (a timestamp is added). The user name comes from the home folder name.
- Resume works from the saved record (also after a restart): it reruns the first step that did not pass and was not accepted.
- R6: `tauri-plugin-persisted-scope` plus `fs:allow-copy-file` (APPDATA only). The destination folder is picked with the dialog with `recursive: true`, which adds it to the runtime fs scope;
  the existing mkdir/write-file/remove permissions then work there. No blanket write scope.

**Delivered scope**
- R1 pipeline engine (`src/lib/pipeline.ts`): ordered steps (tier + mode), stop on first failure, cancel marks the rest skipped, resume from the failed step, notification at the end.
- R2 release definition per profile (Settings → Release): editable steps (default Unit and L1 per tier), forced clean/no skip/no module filter/no `-T`, offline follows the global setting,
  artifact tier/module/pattern configurable, destination via folder picker, never overwrites without asking.
- R3 preflight checks; R4 evidence; R5 Release page (sidebar Rocket icon); R6 artifact copy outside app data; Resume.
- Decisions (user, 2026-11-14): evidence is the Maven output of each step (PDF, Word or both); no preflight service checks (L1 uses in-memory H2); a release follows the offline setting;
  destination path template configurable (`{dest} {label} {version} {date} {profile} {prop:Name}`); "Release anyway" allowed with **Continue anyway** / **Package anyway**,
  each needing a short reason, and the record is marked RELEASED WITH FAILURES.

**R7/R8 redesign** (same day; awaiting try-out)
- **Release page.** The landing is a table of earlier releases (label, type, date, status, duration, branch, artifact); a row opens the release's detail (steps, paths with copy buttons,
  ticket table, Resume). **NEW RELEASE** asks for MAIN or HOTFIX and opens the **Create release** view: Release info (label prefilled from `labelTemplate`, last label prefilled from the previous
  record or note), Branches, Checks, then the run (timeline, live log, failure decisions) and the Release note.
- **Checks block** on: a tier not on the required branch, uncommitted tracked changes, unpushed commits (ahead), behind the upstream, no upstream, version-chain errors and destination problems.
  Untracked files only warn. "Behind" is the last fetched state: the release flow never fetches. A resume only warns on dirty/ahead/behind, but the branch still blocks.
- **Release types.** MAIN (each tier on its configured release branch) and HOTFIX (branch picked per tier from the local branches, filtered by `hotfixPattern`).
- **Release note.** `releaseNote.ts` (pure: subject parsing, mapping, grouping by JIRA ID, mergeRows), `noteGen.ts` (ranges, JIRA summaries, file I/O), `noteDoc.ts` (docxtemplater + pizzip, history read-back).
  Range per tier: the previous release's recorded HEAD, else the newest `REL` commit, else a manual pick (last 50 commits). Titles are JIRA summaries only; without JIRA the commit title is used and a
  "Retry JIRA" button appears. The table is saved into the release record (Save) and can be edited later. Commit format `TYPE | JIRA-ID | Title | AREA | [L] | description`;
  type mapping and excluded types are configurable; impact area = the tiers whose repo has commits for the ID (kept in the review table and evidence only).
- **Template.** `src/assets/release-note.template.docx` made once from the user's filled note (styles, header, footer kept). Placeholders:
  `{label} {lastLabel} {client} {baseline} {branch} {coreVersion} {countryVersion}`; row loops `{#history}{date} {version} {description} {author}{/history}`,
  `{#newFeatures}`, `{#changed}`, `{#removed}`, `{#defects}` (each `{reference} {description}`). Overridable in Settings > Release > Evidence / Templates.
  Revision history is read from the previous release's note, then the new row is appended.
- **Layout.** `<dest>\<label>\` holds the EAR (built name), `<label>.docx` and `evidence\` (evidence documents and the step logs).
- **Settings.** Per profile: `release.mainBranch` per tier (SFC `development_sfc`), `hotfixPattern` (`*-hotfix`), `labelTemplate`, `note.*` (template path, Core/Country environment line templates,
  type map, excluded types, type priority). Global: `releaseAuthor`. All migrated in `normalizeSettings`.
- **Records** gain type, label, lastLabel, per-tier branch and full HEAD (`head`, the next boundary), `destDir`, `noteEnv`, tickets, ranges, `notePath`, `noteTemplate`. Older records load as MAIN with the version as label.
- **Capabilities.** Read-only git entries `git-rev-parse-upstream`, `git-rev-list-up`, `git-log-range`, `git-log-recent`, `git-log-grep`; `shell:allow-open` for the JIRA links.
- **Build page.** Tier cards show only the branch name; the GIT popup keeps the full detail.

**JIRA service**
- `src/lib/jira.ts`: `testConnection()`, `getIssues(keys)`. JIRA Cloud, Basic auth `email:apiToken`. Search is `POST /rest/api/3/search/jql` (falls back to `/search` on 404/410), batches of 50,
  15 s timeout, in-memory session cache; missing or inaccessible keys come back with `found: false`.
- Requests go through `@tauri-apps/plugin-http` (no webview CORS); the capability allows only `https://*.atlassian.net/*`.
- The token is never in `settings.json`: it is stored in the Windows Credential Manager (entry "OMS Forge" / `jira-api-token`) by four small Rust commands in `lib.rs` (`keyring` crate).
  The UI can only set, delete or test for it; it is read only inside the request function and never logged.
- `settings.jira = {baseUrl, email}`, migrated in `normalizeSettings`; `baseUrl` is seeded with the DirectFN site.

## Release Notes standalone page (implemented 2026-11-14, awaiting try-out)

- `NotesPage.tsx`: a release note without a release run. Top: saved drafts and generated notes (paged, Empty when none); below: stepper SOURCE (tiers, start per tier: last REL commit /
  last release record's HEAD / picked commit, end = HEAD, commit counts), CHANGES (shared ticket table, JIRA titles, copy as text/markdown), LABEL (label template prefill, last label),
  GENERATE (author, earlier note, output folder, Word file, Open folder).
- Drafts are `<appData>/notes/<id>/note.json` (`lib/noteDraft.ts`) plus a copy of the generated .docx; they never appear in Release history and do not affect the next release's boundaries.
- Shared with the release wizard: `lib/useNoteRows.ts` (rows, collect, JIRA, paging) and `release/NoteParts.tsx` (`NoteTable`, `NoteGenerateFields`); `noteGen.ts` has `renderNoteDoc`
  (used by `generateNote` and `generateDraftNote`).
- Capability `explorer-select` (explorer `/select,<drive path>`) for "Open folder" (`lib/openFolder.ts`).

## Apps page (formerly Integrations)

- `IntegrationsPage.tsx`: a grid of cards (icon, name, description, status badge); a configurable card opens its detail view (back button). Data-driven by the registry
  `src/lib/integrations.ts` (`id`, `name`, `icon`, `description`, `status(settings)`, `Detail` or null); a new integration is one entry.
- **JIRA** is real (`components/integrations/JiraDetail.tsx` wraps `JiraSection`; settings stay in `settings.jira`, Save in the detail view). **MCP** is the second real integration
  (`components/integrations/McpDetail.tsx`; the server keeps running whatever page is open). **WinSCP** and **Email** are COMING SOON cards.
- Each real integration has an on/off Switch on its card and in the detail header, confirmed in a dialog; the badge shows DISABLED. State: `settings.integrations.enabled`
  (id -> boolean, missing = on, migrated) for JIRA; MCP uses `settings.mcp.enabled` (single source; helpers `isIntegrationEnabled` / `integrationEnabledPatch` in `settings.ts`).
  JIRA off: lookups skipped (notes use commit titles, "JIRA integration disabled"), Test and Look up disabled.

## Phase MCP: build feedback for Claude Code

**Phase 1** (read-only stdio server)
- `mcp/` (package `oms-forge-mcp`, pnpm workspace member; TypeScript, `@modelcontextprotocol/sdk`, `zod`; `pnpm --filter oms-forge-mcp build` -> `mcp/dist/index.js`).
  Launched by Claude Code over stdio (`node <abs>\mcp\dist\index.js`); the app need not be running. Reads the app data folder (`%APPDATA%\com.msb.omsforge.app`, override with env `OMS_FORGE_DATA`) and never writes.
  Tools: `last_run`, `list_runs`, `run_failures`, `test_failures`, `wait_for_run`, `release_history`, `workspace_info` (no secrets, no JIRA data). Output capped (about 14 000 characters).
- App side (`src/lib/summary.ts`, written by `RunRecorder`): `runs/<id>/summary.json` at start, on every tier change, on a 10 s heartbeat and at the end; `live.json` in the data root points
  at the active run (`runId, dir, status, startedAt, updatedAt`). A "running" summary without a fresh heartbeat (60 s) is reported as interrupted. Older runs without a summary are read from `run.json`.
  summary.json: `runId, dir, workspace, mode, selection, status, startedAt, endedAt, durationMs, javaVersion, release?, tiers[]`; a tier: `tier, role, label, path, status, exitCode, durationMs, startedAt,
  reason, command, crashed?, errors? (compile errors file:line + message, then other [ERROR] lines; failed tiers), tests? {run, failures, errors, skipped}, failedTests? (class, method, module, kind, source, message, trace)`.
- MCP detail: server file status, editable path (`settings.mcp.serverPath`; empty = derived from the dev location `<repo>\mcp\dist\index.js`), the `claude mcp add` command and a `.mcp.json` snippet
  (copy only; OMS repos are never written), the tool list, the data folder, and "Copy last failure for Claude" (markdown digest).

**Phase 2** (HTTP bridge and build requests; `pnpm build` and `cargo check` pass; awaiting try-out with Claude Code)
- **Rust bridge** `src-tauri/src/mcp.rs` (thin; crate `tiny_http`): `mcp_start(port)` / `mcp_stop` / `mcp_reply(id, body)`. POST `/mcp` on `127.0.0.1:<port>` (default 47821), JSON-RPC as `application/json` (no SSE).
  It rejects a Host other than 127.0.0.1/localhost and any Origin other than absent or `null` (403), and a missing or wrong `Authorization: Bearer` (401; token in the credential store as `mcp-token`, read per request).
  It emits `mcp-request {id, body}` to the webview and waits for `mcp_reply` (30 s; 30 min for `wait_for_run` and `request_build`); notifications get 202. Started by the frontend only when `settings.mcp.enabled`.
- **TS** `src/lib/mcp/`: `protocol.ts` (initialize, ping, tools/list, tools/call), `tools.ts`, `runData.ts` (port of the stdio server's reads), `store.ts` (status, last 50 requests, pending approval, "allow 30 min"),
  `token.ts`, `useMcpServer.ts` (lifecycle), `attention.ts` (notification and window to front). `McpApprovalDialog.tsx` is the prompt.
- **Tools:** the phase 1 read tools plus `get_build_status`, `request_build({mode, tiers?, modules?, reason})` and `cancel_build`. `request_build` validates the mode against the configured build modes,
  tiers and modules against the tier's root pom, then asks in the app (or auto-approves, or within "Allow for 30 min"). Denied returns "denied by user"; a running build or release returns "busy".
  It runs through the normal path (pre-run version check, log, history, notification, Stop button) and returns the same summary, failures and failing tests as `wait_for_run`.
  A version-check error is returned to Claude instead of opening the popup. `cancel_build` stops only a build Claude requested.
- **Settings** `mcp: { enabled, port, autoApprove, serverPath }` (migrated). MCP detail: Enabled, Port, Auto-approve, status, the registration command (token masked, full text on copy), Regenerate token,
  recent requests, tool names and the stdio fallback line. The stdio package stays as a read-only fallback for when the app is closed.
- **Capabilities:** `core:window:allow-show`, `allow-unminimize`, `allow-set-focus`.

## Workspaces: shared defaults + overrides (implemented 2026-11-14)

- `settings.defaults: ProfileDefaults` (jdkId, versionCheck, baseBranch, per-tier extraArgs/baseBranch/skipModules/threads, release). A workspace is
  `{ id, name, tiers: {path, label}, overrides: DeepPartial<ProfileDefaults> }`; required: name and three paths. Objects merge, arrays replace.
- `resolveProfile(settings, id?)` returns the merged legacy-shaped `Profile`; `getActiveProfile` and `profileByName` use it. All build, release, preflight, pipeline and version-check code reads that.
- Migration (no `defaults` stored): the active (else first) profile's fields become the defaults; each profile keeps only differing fields as overrides. Stored data is re-normalized and overrides re-derived on every load.
- Settings: a scope switch (DEFAULTS or a workspace) in the header. In a workspace scope each field shows INHERITED or OVERRIDDEN with a reset button (`Overridable` in `settings/shared.tsx`).
  Global settings (Maven, RAM, JDKs, modes, JIRA, git gate, notifications, author) have no badges.
- Add workspace wizard (`WorkspaceWizard.tsx`): name, three folders (pom.xml checked), label default = folder name, detected suggestions (`lib/workspaceDetect.ts`: EAR module from `<packaging>ear</packaging>`
  in Custom modules, `{prop:X_V_Prefix}{prop:Y_V}` label templates) as checkboxes, and "Copy overrides from" another workspace.

## Artifacts: disk cleanup (reworked 2026-11-14, awaiting try-out)

- Page `ArtifactsPage.tsx` (sidebar ARTIFACT, Ctrl+6), logic in `lib/artifacts.ts`. Scan is manual (Scan / Rescan), async, shows progress and can be stopped. `target/` folders are no longer scanned or cleaned.
- Scans only the cleanup root `<settings.m2Repo><settings.m2CleanupPath>`, i.e. `~/.m2/repository/com/dfn/oms` (the group path is editable on the page and in Settings > Local repository; migrated in `normalizeSettings`).
- Grouped by version: a version folder is `<root>/**/<artifactId>/<version>/` (holds a .pom). Per version string: artifact count, total size, last modified, SNAPSHOT marker; sort by version
  (numeric-aware, newest first) or size; expandable rows list the artifacts; paged.
- "Delete selected versions" removes that version folder under every artifact. Confirmation lists versions, folder count and size; disabled while a build or release runs.
- Security: capability `fs:allow-remove` allows `$APPDATA`, `$APPDATA/**` and `$HOME/.m2/repository/com/dfn/oms/**` only. Before every remove `removalProblem` checks: no `..`, strictly inside the cleanup root,
  never the root, at least `<artifact>/<version>` deep, contains a .pom. A root outside the capability glob can be scanned but not cleaned; the page shows a message.

## Settings and data

- [x] Settings navigation (`settings/SettingsNav.tsx`, `registry.ts`) with groups: profiles, build commands, performance, release, git gate, integrations, data.
- [x] Settings > Git: the git gate switches (see Phase B).
- [x] **Clear app data** (`settings/DataGroup.tsx`): the user picks which kinds of app data to clear (runs, releases, notes, crash files, and others; `clearData` in `lib/appData.ts`) and confirms.
- [x] Settings migrations: every settings shape change is handled in `normalizeSettings` (`src/lib/settings.ts`).

## Build page stepper

- [x] Build page has a two-step stepper (shared `components/Stepper.tsx`, also used by the Release page): BUILD LOG (the log viewer, kept mounted) and RESULT (status, run folder, error, failed-tests link, tier and module bars, failed tests list with the Tests-page filter wiring). A run start opens BUILD LOG; a finished run opens RESULT; RESULT is disabled until a result exists and shows a status dot. Command-palette log actions switch to BUILD LOG first.

## Slowest tests chart

- [x] **Slowest tests** (`SlowestTests` in `components/TestCharts.tsx`): ranked bars of the 10 slowest tests, toggle Tests | Classes (a class is the sum of its stored testcases), tier tabs like the module bars. Neutral bars, a dot for failed (danger) or skipped (muted), `Class.method` label with the full name in the tooltip, module as secondary text, duration right-aligned. Shown on the Tests page, the Build RESULT step and the History run detail.
- [x] Parser collects testcase times (`parseReportXml`); the top 50 slowest testcases per tier are kept as `digest.slowest?: { module, className, method, timeMs, status }[]` and stored in `run.json` (`runlog.ts`, read back in `history.ts`). Older runs have no `slowest`, so the chart shows an empty note. Classes mode only sees those top 50 testcases per tier.

## Build controls card and keyboard flow

- [x] Smart build is now the top strip of the Run controls card (one card): SMART BUILD title with chevron, one-line summary, "Apply" (only when the suggestion differs from the current tiers) and a Refresh icon button. Expanding shows the per-tier details and "Also pick changed modules". `SmartBuildPanel` is rendered inside `RunControls` (props `profile`, `onSmartApply`); App.tsx no longer renders a separate card.
- [x] Wizard-like keyboard flow in `RunControls`: the Build mode tab is focused when the page opens; arrows select (automatic activation); Enter goes mode -> tiers -> Run build (Enter on Run starts the build); Shift+Enter or Escape goes back one group. Custom mode: Enter on the mode tab focuses the custom-args input, Enter there goes to Tiers. Inputs, dialogs and running state are not hijacked. The focused tab group gets a hairline ring;

## Run zip export and clear-data guard

- [x] **Export zip** on a History run detail and on the Build RESULT step (`components/ExportZipButton.tsx`, `lib/runExport.ts`, `fflate`). Save dialog defaults to `<runId>-<profile>.zip`; the zip holds the run folder files (tier logs, run.json, summary.json, crash copies) plus, for failed test classes only, `TEST-<class>.xml` and `<class>.txt` read (read-only) from the tier folders under `reports/<tier>/<module>/<surefire|failsafe>/`. settings.json is never included. Shows a spinner, then the saved path, file counts and "Open folder".
- [x] Capability: added `dialog:allow-save`; the dialog-picked path is added to the fs scope at runtime by the dialog plugin, so `fs:allow-write-file` stays limited to `$APPDATA`.
- [x] **Clear app data** is disabled while a build or release is live (`busy` prop through `SettingsPage` and the settings context), with the note "Stop the build/release first."; the action is also guarded.

## Re-run failed tests and open failure in IDE (implemented, awaiting try-out)

- [x] **Re-run failed (N)** (`components/RerunFailed.tsx`, `lib/rerunFailed.ts`) on the Tests page and the Build RESULT step; on a History run detail it only offers "Copy re-run failed command". One Maven command per tier with failures, in tier order: `mvn -B <flags of buildBase> <mode args> [-o] -pl <failing modules> [-am] test <tier extra args> -Dtest=Class#m1+m2,Class2#m3 -Dsurefire.failIfNoSpecifiedTests=false -DfailIfNoTests=false`. Failsafe failures use `verify` and `-Dit.test=` (the IT profile from the last mode, else the first IT-looking mode). Skip-test flags (`-DskipTests` and similar) are dropped; parameterized suffixes are already stripped by the report parser; a class-level failure selects the whole class. Switch "-am (rebuild changed dependencies in the tier)" is on by default.
- [x] Runs through the shared path: `useBuild.runOne` with `argsOverride`, so output goes to the shared log and the run is recorded as a normal run (mode `test`, new optional `kind: "failed-rerun"` in run.json, read back into `RunRecord.kind`; History shows "Failed rerun"). The runner skips tiers without an `argsOverride` entry and, for this kind, keeps going after a failing tier. It also passes the pre-run version gate (`pendingThunk`).
- [x] **Smart build pre-check** (`checkUpstream`): if a tier below the highest failing tier is changed or unknown since its last successful build, a dialog offers "Build <CORE>..<tier> first, then re-run failed" (one normal run per tier, current mode, whole tier, stops on failure), "Re-run anyway" or "Cancel".
- [x] **Result** (`RerunOutcomes`): per test now passing / still failing / did not run, from the fresh `TEST-<class>.xml` files (modified since the run started) compared with the previous failed list (`collectOutcomes`).
- [x] **Open failure in IDE**: setting `ide: { kind: "vscode" | "idea" | "none", path? }` (Settings > General > IDE; migration in `normalizeSettings`; for settings without `ide`, `loadSettings` detects VS Code by running `code --version`, else none). `lib/ide.ts` finds `<tier>/<module>/src/test/java|src/it/java/<pkg>/<Outer>.java` (inner classes map to the outer file) and the line of the first `at <class>.<m>(File.java:NN)` frame (digest trace, else the full trace read from the report XML, else 1). The failed test name, an Open icon button and the stack trace lines (expandable "Stack trace" in `TestDigest`) open the file. If the IDE cannot start, `path:line` is copied to the clipboard and the digest shows a note.
- [x] Capabilities: `shell:allow-execute` entries `ide-code-version` (`code.cmd --version`), `ide-code` (`code.cmd -g <abs .java path>:<line>`) and `ide-idea` (`idea64.exe --line <digits> <abs .java path>`), every argument validated by regex (no `& % ^ " < > | ? *`). The shell scope cannot take a typed program path, so the IDE is started by name from PATH (the IDE setting has no path field in the UI).
- Limitations: a failsafe-only tier still runs its unit tests in `verify`; nested/inner test classes are selected by their `Outer$Inner` simple name, which surefire may not match; History digests keep no stack trace, so the line comes from the report files still on disk.

## Deferred items cleared (implemented, awaiting try-out)

- [x] **Notes page: delete a draft.** Trash icon on each draft row opens a confirm dialog; `deleteNoteDraft` (`lib/noteDraft.ts`) removes only `<appData>\notes\<id>\` (id must be a plain folder name). A note already written to its output folder is not touched.
- [x] **Standalone notes: Core/Country versions.** `renderNoteDoc` (`lib/noteGen.ts`) reads each tier's root pom.xml version via `readTierPoms(settings, profile)` (now takes an optional profile) and writes `<version> (Core)` / `<version> (Country)`; "-" only when the POM is unreadable.
- [x] **Workspaces: main-branch suggestions.** Settings > Release > Branches: each main release branch field keeps free text and gets a "Branches" dropdown of the tier folder's local branches (`listLocalBranches`, existing read-only `branch-list` gate action), main/master/develop/release names first. Shown only in a workspace scope (a folder is needed).
- [x] Per-tier label: already editable per workspace (Settings > Workspaces > Tier folders > Label); it is part of the workspace identity, not an override, so nothing added.
- [x] **Artifacts: last scan remembered.** `<appData>\artifacts-scan.json` (`saveScanCache`/`loadScanCache`/`clearScanCache` in `lib/artifacts.ts`) holds the scan and its time; the page opens with it and shows "Scanned <time ago>" and Rescan. Ignored when the cleanup root differs, cleared when the cleanup folder is changed, rewritten after a delete (entries removed, original scan time kept).

## Release note template mapping (implemented, awaiting try-out)

- [x] **Placeholder mapping** (`lib/noteMapping.ts`, no Tauri imports). The template's placeholders are found by scanning the text of the .docx body, headers and footers (`scanTemplate` in `lib/noteDoc.ts`): single tags and `{#X}...{/X}` sections with their inner tags. Each placeholder gets a value from a closed list of sources: fixed fields (release label, previous label, client, baseline, branch, Core/Country version, workspace name, today's date with a pattern such as `dd/MM/yyyy`), the lists (revision history, new/changed/removed/defects) with their row fields (history: date, version, description, author; the others: reference, description, type, link), fixed text, "ask when generating", a user variable, or empty. A mapping is plain data and is never executed.
- [x] **Settings > Release > Release note**: a Variables card (`release.note.variables`, name + value) and a Template mapping card (`release.note.mapping`), both per workspace through `<Overridable>`. One row per placeholder (section rows indented), a source select, an extra input (text, date format, question + default), and a badge (Auto-matched / Unmapped / Mapped). Rows whose placeholder is no longer in the template show "Missing in template" with a remove button. A new template keeps the rows whose placeholder still exists. **Preview with sample data** writes `<appData>\note-preview\preview.docx` and shows it in Explorer.
- [x] **Name matching**: placeholders with no row are matched by normalized name (case, underscore, dash, space insensitive) and obvious synonyms (RELEASE_NO to label, PREV to previous label, CORE_VER to Core version, KEY/TICKET to reference, TITLE to description, ...). An empty mapping with the built-in template renders exactly as before (checked: identical text to the plain data render).
- [x] **Ask when generating**: the Notes editor (GENERATE step) and the Release note panel show a "Template inputs" section with one field per ask placeholder. Answers are saved with the draft (`NoteDraft.inputs`) or the release record (`noteInputs`), and the last answers of a workspace prefill the next note (localStorage `oms-forge.noteInputs`), then the row's default.
- [x] Migration: `normalizeRelease` normalizes `note.mapping` and `note.variables` (missing = no rows, no variables).
- Limitations: only the default `{ }` delimiters are scanned; a placeholder expression (`{a.b}`, filters) is shown as its raw text; nested sections show their inner tags under the outermost section only; sections inside a section are listed as their own top-level rows; the mapping rows are an array (not a tag-keyed record) so a workspace override replaces them as a whole; the preview is shown in Explorer, not opened in Word; the docxtemplater InspectModule needs `lodash`, which is not installed, so the tags are read by scanning the template text instead.

## UI audit, pass 1 (implemented, awaiting try-out)

- [x] **Settings page** no longer remounts on save (App's `key` removed). The draft re-seeds from the stored settings only after our own save or when it has no unsaved edits, so scroll, section, search and the Saved flag survive.
- [x] **Stepper**: the active step stays focusable (click ignored, `aria-current`), focus ring and hover colour, truncating labels.
- [x] **Dialogs**: `DialogContent` clips overflow; new `DialogBody` (scrolling body) used by VersionDialog, WorkspaceWizard, RerunFailed, CreateRelease (switch-branch and checks dialogs) and the Clear data dialog; close button is a 32px hit area with hover background.
- [x] **Log search**: Escape clears a non-empty query first (and stops there), otherwise passes through (maximized log, dialogs). Z-index scale documented in `index.css` (chart tooltip 10, maximized log 20, overlays 50); chart tooltips aligned to 10.
- [x] **Charts**: Test charts tooltip clamps at the first/last segment and truncates long names; BuildTrendChart tooltip is clamped inside the chart and measured, the per-run hit rects are mouse-only and the chart is one focusable group (ArrowLeft/Right move the hovered run, Enter/Space open it); SVG text >= 10px; SVG colours use `var(--chart-N)`, `--accent`, `--primary`.
- [x] **Tab stops**: slowest-test rows no longer take focus.
- [x] **Top bar**: workspace select and Java badge truncate (title on the inner text).
- [x] **Sidebar**: Ctrl+1..8 ignored when the event is handled or a dialog is open; active tile has a 2px left rail; status dots are `role="img"`; active/inactive classes shared with the settings nav through `components/navTile.ts`.
- [x] **Notify popup**: pauses on hover robustly (mouse enter/move, `:hover` re-check after a remount); the popup is a focusable button, Enter opens the app.
- [x] **Empty states** use `ui/empty.tsx` (new `compact` variant for inline panels): History, Artifacts list, Tests class list, build-time chart, log viewer, MCP "Recent requests" (previously blank).
- [x] **Tokens instead of hex**: added `--surface-hover` (#141414), `--surface-active` (#1a1a1a), `--surface-line` (#2a2a2a) with Tailwind colours; remaining ad-hoc hex in classes replaced by `border-accent`, `border-border`, `bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `hover:border-ring`, `bg-background`. Kept: TitleBar close hover (#c42b1c) and the native window colours. Inactive sidebar/settings-nav text and a few chart greys are now the muted-foreground / chart tokens (slightly lighter than the old hex).
- [x] **`PanelHeader`** (`components/PanelHeader.tsx`): used by the Settings page header, release `Panel`, Test charts panels, Build time chart, History "Module times", MCP sections, Tests page cards and the Re-run result card.
- [x] Dead `lastMs` prop / `lastTierDuration` usage and the `pastRuns` state removed from the Build page.
- [x] **Motion**: tooltip delay 500 ms (skip 300 ms); Button uses specific transition properties and `active:scale-[0.97]`; Switch/Tabs no longer `transition-all`; global reduced-motion block; notify-in easing `cubic-bezier(0.23,1,0.32,1)` 200 ms; command palette fades only (no zoom).
- [x] **TierCard**: an unselected tier dims its body to 60% but keeps the CORE/COUNTRY/CUSTOM title at full strength.

## UI audit, pass 2 (implemented, awaiting try-out)

- [x] **Type scale**: no 9/11/13px left except the 11px/13px settings-nav rows now `text-xs`; sidebar labels 9px -> 10px with `tracking-wider` (8-letter labels like SETTINGS/ARTIFACT estimated at ~58px of the 64px tile; check visually). Hand-rolled muted 10px labels and table headers (Stepper, release list, note parts, template mapping, notify popup, notes steps) use `.field-label`. `.panel-title`/`.field-label` moved into `@layer components` so a utility (colour, alignment) can override them. Toned status labels (warning/danger) keep utilities.
- [x] **Toolbar heights**: Button `sm` is `h-8` and `icon-sm` `size-8`; select trigger `size="sm"` is `h-8`. Top-bar/Settings/BuildTrendChart triggers use `size="sm"`; LogViewer icon buttons use `icon-sm`.
- [x] **PanelHeader** on Artifacts (both cards) and Apps; Notes list already used it via `Panel`; McpDetail and TestsPage panel bodies re-indented. Settings `SectionHead` left as is (title plus description, not the same pattern).
- [x] **LogViewer**: prev/next are `variant="secondary"`; the Follow label has padding, pointer cursor and a focus ring.
- [x] **`useCopied()`** (`src/lib/useCopied.ts`, clears its timer on unmount) used by McpDetail, PathText `CopyButton`, RerunFailed, VersionDialog.
- [x] **`<Hint label kbd?>`** (`components/Hint.tsx`) replaces native `title` on icon-only buttons: window buttons, log prev/next/maximize, copy button, Notes/NoteParts/TestDigest/SmartBuild/ReleaseGroup/TemplateMapping/settings reset buttons. Kept native `title` on disabled-state-dependent buttons (delete workspace/JDK/mode, Open in JIRA) and truncated text.

## Themed tooltips everywhere (implemented, awaiting try-out)

- [x] Every native `title=` tooltip in `src/` replaced by `<Hint>` (`components/Hint.tsx`). Hint now takes any ref-forwarding child (`asChild`), a `ReactNode` label (multi-line, `max-w-[28rem]`, long tokens wrap, capped at 30 lines with "...and N more"), optional `kbd` and `side`; a falsy label shows nothing. `wrap` puts a disabled control inside a focusable span so its reason still shows.
- [x] One `TooltipProvider` (delay 500/300) in `main.tsx` wraps both the App and the notify window.
- [x] Disabled Tab triggers (Build mode / Tiers) show their tooltip only while enabled (a wrapper span would break the tab list layout).
- [x] CLAUDE.md UI style: tooltips only via `Hint`, never native `title=`.

## UI polish: boxed inputs, section heads, pre-audit shades

- `Input` has `variant="box"` (bg-input/20, h-8, border, px-2, text-xs, no underline) for toolbars and table rows: Artifacts cleanup folder, template mapping rows and variables, release note rows, RunControls custom args, MCP port, release pattern. Settings form fields keep the underline style.
- `SectionHead` (settings/shared.tsx) matches PanelHeader typography: `.panel-title`, muted text-xs description, tighter spacing, no border.
- Restored the pre-audit shades via tokens in `index.css`: `--surface-input` #111, `--hairline` #1f1f1f, `--chart-grid`, `--chart-line`, `--chart-tier-1..3` (#a3a3a3/#6b6b6b/#424242), `--nav-active` #e5e5e5 (plus `--nav-idle` for command/settings nav). Global `--foreground`/`--border` unchanged.

## UI review: worst-case data and motion

- [x] `src/lib/duration.ts`: shared `formatDuration` / `formatSeconds` (rounds before splitting, `Xh Ym` from one hour, "-" for non-finite). Used by TierCard (still re-exports `formatDuration`), TestCharts, BuildTrendChart, HistoryPage; TierCard running clock shows `h:mm:ss` from one hour.
- [x] Test digest fields guarded with `?? 0` (TestCharts, TestDigest, HistoryPage release steps); `<0.1%` for tiny non-zero shares; module bars: counts cell `min-w-44`, "Show all" list scrolls (`max-h-[28rem]`), 200-row cap with "Show more", `Math.max` spread replaced by reduce.
- [x] BuildTrendChart: hour-based ticks beyond the table (max 8), runs with total <= 0 dropped, select triggers `max-w-56` with truncated value, tooltip `max-w-72`.
- [x] Long names: TestDigest (`[overflow-wrap:anywhere]`, chip/tier heading truncation, crash files break-all), RerunFailed tier/module span, History release steps, run header (profile, `-pl`, args in Hint), SmartBuildPanel, RunControls module summary (`max-w-[40ch]`, "N modules" for long names) and mode tabs, App RESULT error box and "Logs saved to" row, Stepper `min-w-0`, TierCard title truncation.
- [x] History table `min-w-[74rem]`; ModuleTimes 200-row cap with "Show more" and `name#index` keys; `key` moved onto `<Hint>` roots in mapped lists; proper plurals (run/runs, test class/classes, module/modules).
- [x] TestsPage: datalist and module Select capped at 200, three-column grids from 1400px, error text wraps; Enter handlers (TestsPage, ArtifactsPage) ignore IME composition.
- [x] LogViewer: "all" tab uses `store.all` without copying (match memo keyed on `version`); search query via `useDeferredValue`.
- [x] Motion: command palette instant; accordion content animates (`animate-accordion-down/up`, 200ms) with chevron `duration-200`; button/dialog/select/tooltip use `cubic-bezier(0.23,1,0.32,1)` (dialog open 200ms / close 100ms, select 150ms, tooltip no close animation); TierCard progress line scales from the left (300ms, 1.6s pulse while running); Stepper tile/connector `transition-colors duration-150`; switch thumb `duration-150 ease-out`; `.animate-spin` keeps spinning (2s) under reduced motion; TestCharts width transition removed.

- UI: removed self-explanatory helper text in Settings (section descriptions, field hints) and Notes/Create release; `SectionHead` desc is now optional.

## Trace v1 (implemented 2026-11-15, awaiting try-out)

- [x] **Trace page** (sidebar Ctrl+8, `components/trace/`, engine `lib/trace.ts`): is a Jira id, commit hash or text in branch Y, in each tier repo of the active workspace (CORE / COUNTRY / CUSTOM chips). Cherry-picks (different hash) count.
- [x] Per tier: seeds (commits found by `trace-grep`, whole-token match for Jira ids, or `trace-verify` + `trace-show` for a hash), target refs (`trace-refs` filtered by the branch patterns, local and origin as separate columns, "local only" flag), then per seed x ref (4 at a time, cached per run): CONTAINED (`merge-base --is-ancestor`, exit 0), EQUIVALENT (`log --cherry-mark --left-right`, names the copy), MENTIONED (`trace-grep-ref`, merges included, Jira/text only), else NOT FOUND.
- [x] `merge-base --is-ancestor` exit 1 is the normal "no": the gate returns the exit code and never throws on it; only codes other than 0/1 make a cell an error.
- [x] Cherry-mark: the symmetric range `<sha>...<ref>` with `--left-right`; the line of `<sha>` itself marked `=` means the patch exists on the branch under another hash (right-side `=` lines alone could match another ancestor of sha). The copy is named by author time, then subject.
- [x] UI: matrix per tier (cells Contained / Equivalent "as <hash>" / Mentioned / Not found), cell click shows method, matching commit and commands run, last-fetch age per tier from `.git/FETCH_HEAD` mtime ("unknown" when unreadable, warning over 24 h), per-branch summary lines, Copy as Markdown.
- [x] Settings: `ProfileDefaults.traceBranchPatterns` (default main, master, develop*; seeded SFC: development, hotfix/*, release/*), migration in `normalizeSettings` (the stored SFC workspace gets its seed as an override), Settings > Git > Trace via `<Overridable>`. The page edits the list for the session only.
- [x] Git registry: `trace-grep`, `trace-verify`, `trace-show`, `trace-refs`, `trace-ancestor`, `trace-cherry`, `trace-grep-ref` (all read, each with a scoped capability; refs must be `refs/heads|remotes/...`, shas 40 hex). Messages use `%x1f/%x1e` separators instead of `|`; the grep seeds read the full message to filter Jira ids exactly; Since always passes (default 1980-01-01) because capability args are positional.
- [x] **Trace follow-ups (2026-11-15):**
  - **Fetch** (the one lifted "never fetch" rule): registry `fetch` (write, blocked by default; `fetch --prune origin`, capability `git-fetch` with exactly those args). Trace > Repositories: Fetch per tier and Fetch all, each user-confirmed in a dialog, disabled with a Hint while blocked, progress, stderr shown on failure, fetch age and branch list refreshed afterwards. No credential handling. Migration: `git.seen` records the known action ids, so a write action added later (fetch) starts blocked in older settings. CLAUDE.md states the two allowed writes.
  - **Tabs**: CORE / COUNTRY / CUSTOM tabs with a commit count and a status dot (green all present, amber some missing, red error); first tier with results opens; summary lines and per-tier timing inside each tab.
  - **SFC patterns** now `development_sfc, development, *SFC*-hotfix`; the stored first seed (`development, hotfix/*, release/*`) is replaced only when still exactly that. Glob matching is case-insensitive.
  - **Branch picker** (`BranchPicker.tsx`): multiselect popover with search and checkboxes, filled from `trace-refs` over all tiers merged by name (local / origin / both, tiers listed), sorted pattern matches first, then hotfixes newest-first (natural sort), then the rest. The patterns are the default selection (hotfix matches capped at the newest 3); selection shows as removable chips; reloads on page open, workspace change and after a fetch (selection kept). The free-text box is gone from the page.
  - **Performance**: cherry-mark runs only after the ancestor check fails, batched per (seed group, ref): seeds that are ancestors of one newer seed share it as the tip of `log --cherry-mark --left-right <seedTip>...<refTip>` (so the left side holds all of them; each seed reads its own line); unrelated seeds form separate groups. Ancestor and cherry calls use commit shas (tips), so a local and an origin ref at the same tip share results. The range is bounded with `--since=<oldest seed commit date minus 30 days>` (positional arg in the capability). Progress shows n/m checks; Stop works; the cell detail shows tier time, git calls and the slowest cherry run. Measured read-only on SFC Core: a 7680-commit divergence took 6.8 s unbounded and 0.2 s with --since; the Custom repo takes about 0.25 to 0.3 s per ref either way.
- [x] **Trace redesign (2026-11-15):** branch patterns removed (`ProfileDefaults.traceBranchPatterns`, the SFC seed, the Settings > Git > Trace editor and the glob code; older settings drop the field on load through the defaults/overrides re-derivation in `normalizeSettings`). One panel "Repositories & branches" with Fetch all in the header and a row per tier: include checkbox (off = greyed row, picker shows "Tier off — enable to pick branches", selection kept), per-repo branch multiselect (only that repo's refs, local/origin merged, tagged L / O / L+O, grouped Current / Development / Hotfix newest-first / Release / Other, search), removable chips that drop the shared hotfix/release name prefix (full name in a Hint; falls back to the full name when the rest is under 4 characters), fetch icon button and fetch age (warning over 24 h), fetch errors under the row, and a Reset link (current branch + development* + newest hotfix). The selection per workspace and tier is remembered in `trace.json` in the app data folder (`lib/traceStore.ts`); names that no longer exist are dropped on load. The engine runs each tier against its own branches (`runTrace({ tiers: [{ tier, branches }] })`); tabs, matrices, batching, --since, concurrency, progress, Stop and timing are unchanged. Trace is disabled with a Hint when no enabled tier has a branch selected. `BranchPicker.tsx` was refactored into the per-tier picker.
- [x] **Trace UI fixes (2026-11-15):** fixed "0 selected": a trace.json with empty branch lists (saved when the defaults were computed before the refs were readable) counted as stored; on load a stored list with no existing names now falls back to the defaults (a refresh after a fetch still keeps what is picked). Rows are one compact line (checkbox, role, label with the path in a Hint, picker, fetch age, fetch and reset icon buttons). The picker trigger shows the first branch and +N (all names in a Hint), "No branches" or "Tier off"; the popover has a Selected (n) section with Clear and caps each group at 100 rows with "Show more" (search covers all refs). A primary Trace button sits next to the query input (Stop replaces it while running).
- [x] **Trace: one column per branch, all-branches mode (2026-11-15):** the matrix has one column per short branch name, resolved to one tip (origin if it exists, else local; a "local differs from origin" note in the cell detail). L / O / L+O tags stay in the picker only. An enabled tier with no branches picked searches all of its branches (picker shows "All branches"; an empty list persists only when the user chose it, `custom` flag in trace.json): registry `trace-contains` (`for-each-ref --contains <sha>`, one call per seed) gives every containing branch; the equivalent-patch check runs only on the 50 most recently updated branches that do not contain the commit (tab summary says "Equivalent check limited to 50 most recent branches" when capped); no per-ref mention grep; only branches with a hit become columns (development, then hotfix newest first, then the rest); summary "Searched N branches; found in M". In both modes a branch whose tip is dated before the seed's commit is skipped as "none" ("Branch older than the commit"). `trace-refs` now also returns `%(committerdate:unix)`. Measured read-only on SFC: `for-each-ref --contains` 0.16 to 0.18 s per commit (Core 3372 refs, Country), the full ref list with dates 0.27 s.
- [x] **Trace all-branches mode fix and simplification (2026-11-15):** `for-each-ref` does not understand `%x1f` (it printed it literally, so `trace-contains` output never parsed and nothing was "contained"); the format is now `%(refname)|%(objectname)` (registry, capability, parser; no other for-each-ref format uses `%x..`). All-branches mode now only answers "which branches contain each commit": one `trace-refs` call plus one `trace-contains` call per seed (about 7 to 8 git calls for 6 seeds); no cherry-mark, no grep, no cap message. Columns: branches containing at least one seed, development* first, then hotfix newest first, then release, then others; the first 15 show with a "+N more branches" toggle; summary "Searched N branches; found in M". An opt-in button "Check cherry-picks (top 20 recent branches)" (`checkCherryPicks`) runs the batched equivalent-patch check for the shown columns plus the 20 most recently updated other branches. Verified read-only on sa_x_ntpoms: `--contains c5c0bf4987` lists the SFC-hotfix branch (local and origin) in 0.18 s.
- [x] **Trace options and Branches view (2026-11-15):**
  - **Options popover** (SlidersHorizontal icon next to Trace, `TraceOptionsPopover.tsx`, dot when anything differs from the defaults): cherry-pick check on selected branches (default on), cherry-pick check in all-branches mode (default off, branch limit 5..100, default 20; when on it runs right after the contains step, else the result keeps its button), message mention check (default on), skip branches older than the commit (default on). Each shows a muted cost line. Stored globally under the `__options` key of trace.json with defaults for missing fields (`loadOptions` / `saveOptions` in `traceStore.ts`). A verdict that needed a disabled check says "not checked (disabled in options)" in the detail, not "not found".
  - **Per-tier views** (segmented control): Branches (default) and Commits (the existing matrix). Branches = one row per ref, local and origin apart (`TraceRow`, `buildRows` in `trace.ts`): Branch (origin rows as origin/name), Where, Tip date, Status ("All N contained" success, "n of N" or "n equivalent" warning, "None" muted) and a compact commit list with verdict icons; a row expands to the per-commit detail (shared `CellDetail`). Filters Where [All|Local|Origin], Status [All|Contained|Partial|None] (None hidden in all-branches mode) and a name search; sorted by status, then development, hotfix newest first, release, other; 15 rows with "Show more". Selected mode lists every selected branch's refs including "None"; all-branches mode lists only refs that contain a commit. A local ref that points elsewhere than origin gets its own ancestor check (cherry-pick and mention checks use the origin branch; the detail says so); same-tip refs share the verdict. Markdown export is the Branches view (branch, where, status, commits).
- [x] **Trace result redesign (2026-11-15):** `ResultPanel.tsx` replaces the tabs/Branches|Commits/filters layout. Header "Result <query>" with a tier selector (tabs when 2+ tiers have results, else the role as text), Copy Markdown and a `...` menu ("Check cherry-picks (recent branches)" in all-branches mode, "Show commit matrix" with a "Back to branches" link). One muted stats line ("6 commits · searched 1,222 branches · 10.0 s · 106 git calls", plus the cherry-pick coverage). Commits section: each commit once with a number, short hash (copy), subject (Hint), date and a "count in status" checkbox; unticked ones are dimmed and labelled "excluded" or "auto-excluded (REL)"; the exclusion lives in state per result and recomputes every status live. Branch list: search and "Show feature branches", grouped Development / Hotfix (newest first) / Release / Feature-other (hidden with "N feature branches hidden"), one row per branch name (local and origin merged): prefix-trimmed name (full name in a Hint), one dot per counted commit (● contained, = equivalent, ○ missing, · not checked, Hint "#n hash subject: verdict"), status All N / n of N / None, L and O markers (L amber when the local branch differs from origin), tip date MM-DD (YYYY-MM-DD in other years); a row expands to the per-commit detail (local and origin shown when their verdicts differ); 15 rows per group with "Show more". All-branches mode lists only branches with a hit among the counted commits. Removed: BranchesView, the segmented control and Where/Status filters, separate local/origin rows, the stacked summary lines and the cherry band.
- [x] **Trace options added:** "Exclude commits whose subject starts with" (comma separated prefixes, default `REL`, case-insensitive, must be followed by a space, | : - or the end) and "Show feature branches by default" (default off); both in `__options` (defaults for missing fields), the options dot and the Defaults reset. Markdown export: the commit list (excluded marked) and a branch table (name, L/O, status, dots as text).
- [x] **Trace result, branches first (2026-11-15):** the stats line is gone (tier time, git calls and branches searched now sit in the cell detail). Each tier has Branches (M) and Commits (N) tabs; Branches is the default: a flat list (no group headings, no feature-branch toggle; the `showFeature` option was removed and is ignored when stored), one row per branch name, ordered by status (All, partial, None), then development*, hotfix newest first, other A-Z; search plus one 15-row "Show more"; empty state "Not found in any branch"; a hint "N commits excluded from status (REL) — change in Commits" switches tabs. Commits tab: the numbered list with the count-in-status checkboxes and a "Show commit matrix" toggle (inline). The `...` menu only holds "Check cherry-picks (recent branches)" in all-branches mode and is hidden otherwise.
- [x] **Trace tier filter (2026-11-15):** the result header always shows a single-select CORE | COUNTRY | CUSTOM segmented control with each tier's commit count and status dot (tier label in a Hint). Tiers not searched in that run are shown disabled ("Not searched — enable the tier and trace again"); searched tiers with nothing stay enabled with 0. The default is the first searched tier with results, else the first searched tier.
- [x] **UI fixes and light mode (2026-11-17):**
  - **Build controls:** removed the Enter/Escape keyboard wizard and auto-focus in `RunControls` (focus was left on body after a cancelled run). Native tab keys and Alt+1..n tier shortcuts remain.
  - **Selected tabs:** `Hint` (Tooltip asChild) overrides a tab's `data-state` with "closed", so active styles keyed on `data-state` never matched. `ui/tabs.tsx` now styles `aria-selected` with the focus border and ring.
  - **Log viewer:** Go to bottom button next to First error (does not turn Follow on).
  - **Sidebar:** icon-only 48 px tiles; the page name and Ctrl+n show in a `Hint` on the right.
  - **Light mode:** `lib/theme.ts` (dark / light / system, stored in localStorage key `oms-forge-theme`, not settings.json, so `index.html` applies it before first paint and the notify window shares it). Title bar button cycles Dark → Light → System. `:root` holds the light palette (surfaces, charts, darker status colours); `.dark` holds the previous dark values and `color-scheme: dark`. Scrollbar, selection and shimmer use `--foreground`; light logo `oms-forge-logo.svg` in the title bar, splash and notify popup; notify window background follows the theme.
- [x] **Release anyway (2026-11-17):** when every failed check is a git-state check (uncommitted changes, unpushed work, no upstream, behind), the Checks failed dialog offers a destructive "Release anyway" (for a dev test of a version bump before the REL change is pushed). `runPreflight(..., { force })` demotes those checks to warnings the same way a resume does (`Preflight.overridable`); the wrong branch, version chain, destination, setup and git-unreadable errors still block. The release record's `warnings` then lists every overridden check.
- [x] **Per-mode tier extra args (2026-11-17):** `BuildModeConfig.tierArgs` ("Apply tier extra args" switch per mode in Settings). With `-DforkCount=0` the L1 ITs of all Country modules ran in one Maven JVM, the H2 "created" flag leaked from CountryPersistance into CountryAdministration, its setup was skipped and `cacheClearTest_withScheduledClear` hit an NPE. `buildMavenArgs` leaves out the tier's extra args when the mode has it off (runs, previews, release steps); single IT test runs and failed-test reruns with failsafe tests follow the IT mode's switch (`itTierArgs`). Seeded modes: Fast and Unit on, IT off. Migration: stored modes without the field take the seeded default for their id (IT off), else on.
- [x] **Trace: Compare mode (2026-11-17, awaiting try-out):** Trace page has Trace / Compare tabs. Compare lists the commits on branch A that are not on branch B (flat, newest first) per tier repo: per tier an include checkbox, A and B single-select pickers (local and origin refs apart, grouped like the Trace picker), swap, fetch age warning, Compare / Cancel (tiers in parallel). Per tier two side-by-side columns (stacked below 1100px) "ONLY IN A / ONLY IN B" with short branch names (full name in a hint), elapsed time and copy as Markdown in the header; each row has two lines (status glyph: missing, equivalent = same patch via the existing `trace-cherry`, mentioned = its Jira id appears in a message on the other side; short hash with copy, date, author / truncated subject); hovering a matched row highlights its counterpart in the other column, the match button scrolls to it; per-column Load next N (offset paging). One filter bar for all results (client-side): status chips, search over subject/hash/Jira id, author select, Show excluded (excluded-prefix commits hidden by default), Hide matched; the column count shows "shown / loaded (total)" when filters hide rows. UI in `components/trace/ComparePanel.tsx` and `CompareResult.tsx`. Engine `compareBranches` / `compareToMarkdown` in `lib/trace.ts`; new registry ids `compare-count`, `compare-log`, `compare-grep` (read, capabilities `git-compare-count/-log/-grep`, 40-hex tips only). `TraceOpts.compareLimit` (default 50, 10..500, Trace options popover); Compare picks stored per workspace and tier in trace.json under `__compare:<workspaceId>`. Tags: the A/B pickers have a Branches / Tags switch (tags newest first with date, searchable); a tag is picked as `tags/<name>` and resolves to its commit (annotated tags peeled), via registry id `compare-tags` (read, capability `git-compare-tags`). Options popover is per tab (Trace options / Compare options: page size and exclude prefixes); Trace tab is one card with Fetch all, Trace and options in the header. Review fixes: `TraceOpts.compareLookbackDays` (default 180, 30..3650) replaces the fixed 30-day look-back; ComparePanel stays mounted (hidden by CSS); number fields commit on blur/Enter; `CompareResult.aTip`/`bTip` pin the tips so Load next never re-resolves refs.
- [x] **Trace UI audit fixes (2026-11-18):** shared `focus-ring`, `text-2xs`/`text-meta` and `popover-motion` utilities in `index.css`; shared `RefList.tsx` (arrow-key navigation) for the branch and ref pickers; tier rows no longer fade whole when off; Compare rows are list items, focusable, memoized, with a flash after the jump; 24px copy buttons; Compare tier row wraps below 900px.

## Tests page steps (implemented, awaiting try-out)

- [x] Tests page uses the shared `Stepper`: SELECT (run form, class browser, re-run failed bar), OUTPUT (full-height log kept mounted, status line with tier, elapsed time and Stop through the app confirm dialog), RESULTS (failed tests with re-run outcomes, then tier/module bars and slowest tests; empty state before a run). A run start on the Tests page opens OUTPUT, a finished run opens RESULTS; step kept in sessionStorage `omsforge.testsStep`. `Stepper` gained an optional `badge` (danger text, e.g. "3 failed").

## Run files and release copies (implemented, awaiting try-out)

- [x] `RevealButton` (PathText.tsx, "Show in Explorer"; error shown in its tooltip) next to the copy button on the History run folder and release folder rows and on `FilePath` (release folder and evidence paths).
- [x] Tier logs are named `<tier>-<mode>.log` (mode name slug; `custom`, `test`, `rerun` for custom args, single tests and failed re-runs). The name is stored in `run.json` (`tiers[].log`) and `summary.json`; every reader falls back to the old `<tier>.log` through `tierLogFile` (history.ts). MCP package kept in step.
- [x] A release keeps a full copy of each step run folder in `<release>/runs/<n>-<tier>-<mode>/` (always, even if evidence or delivery fails; a copy failure is only logged). The old `logs/` copy is gone; the delivered `evidence\` folder still gets the step logs, named `<n>-<tier>-<mode>.log`. History step rows still open the original run.

## Audit log (implemented, awaiting try-out)

- [x] `src/lib/audit.ts`: `audit(entry)` appends one JSON line to `<appData>/audit/<yyyy-MM>.jsonl` (writes serialized, never throws); `loadAudit` reads newest first and skips bad lines. Every entry has a category: build, release, git, cleanup, mcp, upload (reserved for the WinSCP upload), settings, secrets. Never auto-deleted; Settings > Data cannot clear it.
- [x] Hooks: git write actions in `runGitAction` (incl. blocked, as denied); Maven repository deletes (one entry per confirmed batch); MCP approve/deny/auto-approve and server start/stop; stand-alone build start/finish (a release logs itself, not its steps); release start/finish; settings saved and workspace added/deleted; secret set/remove (name only).
- [x] Settings > Data > Audit log: dense table with category chips, result, month and text filters, details in a hint, and a button to open the audit folder.

## WinSCP EAR upload (implemented, awaiting try-out)

- [x] `src/lib/winscp.ts`: runs the console `WinSCP.com` (the app's saved sites are shared). Per step it writes a small script under `<appData>/uploads/` (`option batch abort`, `option confirm off`, `open "<site>" -timeout=5`, then `exit` for the connection check, `stat "<file>"` to see if the file exists, or `put -transfer=binary -resumesupport=on "<local>" "<remote>"` for the upload), runs it with `/script=` and `/log=`, and removes the script. Output is read as raw bytes (`decode.ts`); only the exit code decides. A percentage in the output drives a progress bar, otherwise the dialog shows elapsed time. Cancel kills the process tree with `taskkill`.
- [x] Settings: `settings.winscp.folder` (global) and `uploads.targets` in `ProfileDefaults` (so each workspace can inherit or override the list via `<Overridable>`): `{id, name, savedSite, remoteDir, defaultOn}`. Migration in `normalizeSettings`. No credentials are stored anywhere.
- [x] Apps > WinSCP is a real integration (enable switch, status, detail page `WinscpDetail`): folder with Detect, workspace scope selector, targets editor with "Test connection" per target (uses the unsaved values), hint to use an SSH key or a WinSCP master password. Switching the app off hides every upload button.
- [x] `UploadDialog`: EAR name, size and build time, target ticks (default per target), then each target in turn: connection check (a timeout or unreachable server shows "Can't reach server. Are you connected to the VPN?" with Retry), file-exists check with an Overwrite / Skip question per target, upload with progress. A failure does not stop the others; "Retry failed" and a per-target Retry. A notification sums up the result.
- [x] Entry points (`UploadEarButton`): Build page run result line (only after a passed run that built Custom with packaging, not a test run or a module subset), History run detail (warns when the EAR in `target/` is newer than the run, or says it is missing), and the Release result (Result panel and the Create release Result step). The EAR is found with the release's `findArtifact` (artifact tier, module and pattern); `findEar` in `winscp.ts` is a thin wrapper.
- [x] Release: the upload is optional and never changes the release outcome. Results are stored in `release.json` (`uploads`), listed on the release result, and written into the evidence documents as an "Upload" section ("Not uploaded" when none); `refreshEvidence` (evidence.ts) rewrites the documents after an upload.
- [x] Audit: every upload per target is logged (`category: "upload"`, target `site:remoteDir/file`; a skipped file is result `cancelled` with detail "skipped, file exists"). Connection checks are not audited.
- [x] Capability: two `shell:allow-spawn` entries (`winscp-x86`, `winscp`) for `C:\Program Files (x86)\WinSCP\WinSCP.com` and `C:\Program Files\WinSCP\WinSCP.com`, args limited to `/script=<file>.txt` and `/log=<file>.log`. Another install folder is refused with a clear message.

## Auto-update

- [x] Auto-update (U4, awaiting try-out): once per launch (not in dev, switch in Settings > General > Updates) the app asks GitHub for the latest signed release. A bar under the top bar offers "Update and restart" or "Later"; it is disabled while a build or release runs, shows download progress, then restarts. Settings has "Check now" with the current version. Install start/failure go to the audit log (category Update). Uses `tauri-plugin-updater` and `tauri-plugin-process` (registration only); `release.yml` signs with the updater key and uploads `latest.json` (`includeUpdaterJson`).
  - One-time setup: (1) `pnpm tauri signer generate -w ~/.tauri/omsforge.key`; (2) paste the public key into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` (now `REPLACE_WITH_UPDATER_PUBLIC_KEY`); (3) add the GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` (key file contents) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; (4) release as usual, then publish the draft release: `releases/latest` only resolves once it is published. The first updatable build is the first one that contains the real public key; older installs need one manual install.

## Build page: no skip packaging, upload after success, background upload

- [x] Awaiting try-out: the "Skip packaging" switch is gone from the Build page; builds always package. Old runs keep their `skipPackaging` field (History "Rerun same" ignores it). The Settings > Performance "Skip modules" section was removed because nothing used it any more; the stored `skipModules` data stays in settings.
- [x] Awaiting try-out: "Upload after success" switch in the Build run controls (shown only when the WinSCP app is on and the workspace has an upload target). Stored as `settings.winscp.uploadAfterBuild` (migration in `normalizeSettings`, default off). After a passed Build-page run with a fresh EAR (same condition as the Upload button) the upload window opens and uploads to the default-ticked targets by itself; the "file exists" question still asks. Not for release steps, test or failed-test reruns, module subsets, or MCP-started builds.
- [x] Awaiting try-out: the upload runs in the background. State lives in `src/lib/uploadStore.ts`; `UploadDialog` (rendered once in `App`) has Minimize and Cancel (a confirm only while a transfer is under way; Esc or the overlay minimizes while running). Minimized, `UploadPanel` shows a download-bar style panel at the bottom right of the page area on every page: EAR name, a bar per target (indeterminate when no percent), percent or elapsed time, status, expand and cancel. When finished it shows done or "N failed" with "Retry failed"; it hides itself after 8 s when all went well. A "file exists" question re-opens the window. Audit and notification are unchanged.
- [x] Awaiting try-out: upload review fixes. A release upload saves into the latest `release.json` (not a stale copy). An auto upload that arrives while one runs waits (latest wins, "Next: <ear>" in the window and panel). Cancelling while the "file exists" question is open records "cancelled". Reload and close ask first while an upload runs. "Upload after success" and the Upload button share `earFreshSince` (`src/lib/winscp.ts`): no start time, no upload; with no new EAR the result line says "No new EAR found, nothing uploaded." MCP builds carry `noAutoUpload` on their own run options. Skip-packaging code paths are gone (old `skipPackaging` in stored runs and `skipModules` in settings are still read). Upload UI: one status-word table, progressbar labels, polite summary announcement, focusable path hints (also in the audit log), Switch controls in the upload window and WinSCP targets, "Remove?" inline confirm, saved-site hint, and bottom space so the minimized panel never covers page content.

## Build page layout refinement

- [x] Awaiting try-out: build controls on one wrapping row (mode, tiers, OPTIONS switches, Run build at the right) with Modules / Commands as a compact row below. The separate stepper card is gone; a Log / Result switch sits in the build log header (and above the result view). Tier cards size to content, show the parent folder path (full path in the Hint and copy), and hide the empty duration. Smart build rows show a short date (full time in a Hint) and "SUGGESTS" as a field label. Tier options read "From COUNTRY".
- [x] Awaiting try-out: `TabsList` has a `size="sm"` variant (h-8) used on the Build page; log toolbar controls are all h-8 and bordered; log search is a `box` Input. Switch: off is a dim thumb on a dark bordered track, on is a bright thumb on a lighter track (app-wide).

## Upload progress (poll the partial file)

- [x] Awaiting try-out: real upload progress. WinSCP.com prints none when scripted, so every 4 s (one poll at a time) a short separate script runs `stat "<remote>.filepart"`; its size gives percent, bytes, a smoothed speed (EMA over sample deltas, resume-safe) and time left (`src/lib/uploadProgress.ts`, `pollRemoteSize` in `src/lib/winscp.ts`). The poll's script and log are deleted after each poll, failures are silent and never audited, and a cancel kills an in-flight poll. The last average speed per target is kept in `uploads/speeds.json`; before the first sample the row shows "about 1m 20s left" (indeterminate bar). Dialog shows `45% · 46.0 of 102.0 MB · 2.4 MB/s · 23s left`, the panel `45% · 2.4 MB/s · 23s left`. Success message: "Uploaded in 42s · 2.4 MB/s". The old "NN%" output parsing is removed.

## Upload: if the file exists

- [x] Awaiting try-out: Apps > WinSCP has "If the file is already there" (Ask each time / Overwrite / Skip), global in `settings.winscp.ifExists` (migration defaults to ask). Overwrite or Skip apply to every target without the prompt (`uploadToTargets` in `src/lib/winscp.ts`).
