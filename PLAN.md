# OMS Forge — Plan

OMS Forge (repo folder `oms-builder`) is a desktop tool that builds the DirectFN NewGen OMS three-tier Maven chain:
Core → Country → Custom. It has a modern UI and is brokerage-neutral: tier folders come from a workspace profile.

## Background

- The OMS workspace contains three separate Git repos, one per tier. They are linked by Maven parents, resolved
  from the Maven repo rather than from sibling folders. A tier must be `mvn install`-ed before the tier above it.
  - SFC example (`D:\PROJECTS\OMS\WORKSPACES\SFC`):
    - Core: `gbl_x_ntpoms`
    - Country: `sa_x_ntpoms`
    - Custom: `sa_sfc_ntpoms`
- Manual flow (Git Bash): run `java8`, then in each tier run one of:
  - `mvn clean install -o` (Unit)
  - `mvn clean install -PIntegrationTestL1 -o` (IT)
  - `mvn clean install -DskipTests -o` (Fast)
- Country has a forked-VM crash during tests. The cause is unknown; the workaround is `-DforkCount=0`.
- Known OMS-side issue (2026-11-14):
  - Core `RMS` fails at `testCompile`, because the test mocks `OMSTransactionManagerWrapperBeanTestMock` and
    `OMSCoreServicesWrapperBeanTestMock` lack the new `gtnIntlTrade*` methods.
  - Fast mode (`-DskipTests`) still compiles tests, so it hits this too.
  - It is not a tool bug.

## Environment (confirmed 2026-11-14)

| Item | Value |
|---|---|
| JDK 8 | `C:\Users\malithab\scoop\apps\openjdk8-redhat\current` (1.8.0_342) |
| Maven | `C:\Program Files\apache-maven-3.8.4` (`mvn.cmd`) |
| Node / pnpm | Node 24.14.0, pnpm 12.4.1 |
| Rust | rustc / cargo 1.100.0 (MSVC toolchain working) |
| WiX | 3.14 (downloaded by `tauri build` for MSI) |

## Tech stack

- **Tauri 2**, with minimal Rust: plugin registration only.
- **React 19 + TypeScript + Vite**, **Tailwind v4**, **shadcn/ui**:
  - preset `b1oVxsfY`, style `radix-sera`, `cn` package
  - flat monochrome near-black UI with square corners
- Plugins:
  - shell (scoped to `mvn.cmd`, `java`, `taskkill /PID n /T /F`, and read-only `git status|rev-parse|log|branch`)
  - fs (read anywhere, write only under `$APPDATA`)
  - dialog
  - notification
  - store
- Identifier `com.msb.omsforge.app`, product "OMS Forge", publisher "MSB".
- Installers: NSIS (per-user) and MSI, both unsigned. They are for personal use and shared with teammates on request.
  Signing is not planned; if the tool spreads, Azure Trusted Signing is the preferred route.

## UI navigation

- A VS Code-style icon sidebar (48px, `Sidebar.tsx`) switches pages: **Build** (Ctrl+1), **Tests** (Ctrl+2), **History** (Ctrl+3),
  **Release** (Ctrl+4), **Release notes** (Ctrl+5), **Artifacts** (Ctrl+6), **Integrations** (Ctrl+7), **Settings** (Ctrl+8, pinned at the bottom; MCP now lives under Integrations). Pages can be switched during a run.
- **Integrations page** (`IntegrationsPage.tsx`): a grid of cards (icon, name, description, status badge); a configurable card opens its detail view (back button). Data-driven by the registry `src/lib/integrations.ts` (`id`, `name`, `icon`, `description`, `status(settings)`, `Detail` or null); a new integration is one entry. JIRA is real (moved from Settings → Integrations; `components/integrations/JiraDetail.tsx` wraps `JiraSection`, settings stay in `settings.jira`, Save changes in the detail view). MCP is the second real integration (`components/integrations/McpDetail.tsx`, the former MCP page; the server keeps running whatever page is open). WinSCP and Email are planned (COMING SOON cards). Each real integration has an on/off Switch on its card and in the detail header, confirmed in a dialog ("Enable JIRA?" / "Disable MCP? ..."); badge shows DISABLED. State: `settings.integrations.enabled` (id -> boolean, missing = on, migrated) for JIRA; MCP uses `settings.mcp.enabled` (single source, helpers `isIntegrationEnabled` / `integrationEnabledPatch` in `settings.ts`). JIRA off: lookups skipped (notes use commit titles, "JIRA integration disabled"), Test and Look up disabled. The palette's "Go to MCP" deep-links to the MCP detail.
- **Release notes page** (`NotesPage.tsx`, implemented 2026-11-14, not yet exercised): a release note without a release run.
  - Top: saved drafts and generated notes (paged, Empty when none); below: stepper SOURCE (tiers, start per tier: last REL commit / last release record's HEAD / picked commit, end = HEAD, commit counts), CHANGES (shared ticket table, JIRA titles, copy as text/markdown), LABEL (label template prefill, last label), GENERATE (author, earlier note, output folder, Word file, Open folder).
  - Drafts are `<appData>/notes/<id>/note.json` (`lib/noteDraft.ts`) plus a copy of the generated .docx; they never appear in Release history and do not affect the next release's boundaries.
  - Shared with the release wizard: `lib/useNoteRows.ts` (rows, collect, JIRA, paging) and `release/NoteParts.tsx` (`NoteTable`, `NoteGenerateFields`); `noteGen.ts` gained `renderNoteDoc` (used by `generateNote` and `generateDraftNote`).
  - New capability `explorer-select` (explorer `/select,<drive path>`) for "Open folder"; needs `cargo check` / a restart of `pnpm tauri dev`.
  - Deferred: deleting drafts, core/country versions in standalone notes (shown as "-"), writing to a UNC folder via Open folder.
- A slim top bar holds the WORKSPACE profile dropdown (disabled while running), and the JDK badge. The git check is a command palette entry ("GIT check").
- **Git gate.** Every git command is a registered action in `lib/gitCommands.ts` and runs only through `runGitAction`.
  Settings > Git lists them (READ/WRITE, used by) with an Allowed switch; a blocked action throws and callers show it as a note.
  `checkout` (Switch branch) is the one git write: blocked by default, scoped capability `git-checkout`. Create release offers "Switch to <branch>" for a tier on the wrong branch (MAIN and HOTFIX); it checks for tracked changes and a local target branch first, then asks for confirmation.
- Badges: a pulsing dot on Build while a run is active; a red dot on Tests when the latest run has failed tests or a VM crash.
- Only actions that conflict with a run are disabled: starting tests, History "Rerun same", the profile dropdown.
- **Tests page** (`TestsPage.tsx`):
  - "Failed tests": the latest run's digest per tier, with Run, Copy rerun and the VM crash notice.
  - "Run a test": inline form (tier, module, Unit/IT, class or `Class#method` with autocomplete).
  - "Test classes": pick tier and module (and Unit/IT), filter the classes found under `src/test/java`, Run per class.
    Loaded lazily, list capped at 200.
  - A live LogViewer sharing the Build page's log store, so a test run streams here. It has the maximize feature.
  - All runs use the same `attemptStart`/`runTest` path (pre-run gate, history, notifications).
- The Build page no longer has the test digest or the "Run test" button; a "N failed tests · View in Tests" line links to the
  Tests page, and the log fills the freed height.

## v1: done (2026-11-14)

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

## v2 roadmap (proposed, to be confirmed with the user)

Ordered by value for daily use and by dependency. Each phase is a separate task.

### Phase A: daily-driver basics (A1 and A2 done; A3 deferred)

**A1. Notification on finish**
- When a run ends, send a desktop notification, e.g. "OMS Forge: FAILED at COUNTRY, 4m 12s" or
  "PASSED: CORE → CUSTOM, 9m 03s".
- Send it only when the window is not focused. A setting `notifyOnFinish` (default on) turns it off.
- Uses `@tauri-apps/plugin-notification` (already registered, `notification:default`). Request permission on first use.
- New code: `src/lib/notify.ts`, plus one call in `useBuild` when the run ends.
- Themed popup: setting `notifications.style` (`themed` default, `windows` = the plugin toast, `off`). `themed` opens a small
  borderless always-on-top window (label `notify`, `index.html?view=notify`, `NotifyView`, `src/lib/notifyWindow.ts`) at the
  bottom right of the main window's monitor; auto-closes after 8 s (paused on hover); click focuses the main window.
  `notify({ body, kind })`: kind sets the accent bar. Capability `notify.json` covers the popup window.

**A2. Run history**
- New `src/lib/history.ts`. `listRuns()` reads `runs/*/run.json`, newest first, with a cap of about 200.
  - A run.json still marked `running` at startup is from an interrupted run; show it as "Interrupted".
- New "History" view, next to Builds and Settings in the header:
  - A table with time, profile, mode, selection, status per tier (status dots), total duration and JDK.
  - Clicking a row opens the run detail. It reuses LogViewer (loading the `<tier>.log` files from disk in place of the
    live store), TestDigest (from `run.json`) and the crash files.
  - Actions:
    - **Rerun same**: loads the run's profile, mode, selection and custom args into the run screen and starts it,
      after confirmation.
    - **Copy folder path**.
    - **Delete run**: removes the folder under `$APPDATA`. The capability already allows this.
- Retention setting: `keepRuns` (default 50). Older run folders are pruned at startup.

**A3. Saved presets** (deferred by the user)
- Settings gain `presets: {id, name, profileId, modeId, selection, customArgs}[]`. Add a migration in `normalizeSettings`.
- Run screen:
  - The presets appear as a row of outlined buttons above the controls. Clicking one fills the controls; Shift+click
    fills them and runs.
  - "Save as preset" saves the current controls.
- Settings → Presets tab: rename, reorder and delete.

### Phase B: Git and version awareness (confirmed; in progress)

Facts from the SFC workspace (scouted 2026-11-14):

- **Core** `gbl_x_ntpoms/pom.xml`:
  - `<version>${OMS_V}</version>`
  - `OMS_V = 3.005.00.0${buildFlavour}_${OMS_V_Suffix}`, which resolves to `3.005.00.0_SFC`
  - no `<parent>`
- **Country** `sa_x_ntpoms/pom.xml`:
  - `<parent>` is `OMSNewGenCore` with the literal `3.005.00.0_SFC`
  - its own version is `${CountryOMS_V}` = `${CountryCode}_${Country_V}_${OMS_V_Suffix}`, which resolves to
    `SAUDI_3.039.00.0_SFC`
  - it also imports the Core BOM with `${OMS_V}`, which is inherited
- **Custom** `sa_sfc_ntpoms/pom.xml`:
  - `<parent>` is `OMSNewGenCountry` with the literal `SAUDI_3.039.00.0_SFC`
  - its own version is `${CustomOMS_V}`, which resolves to `SFC_3.090.00.0`
- **The only cross-tier links** are the two `<parent><version>` literals. Module POMs use `${...}`, never literals,
  and Custom reaches Core only through Country's parent.
- **Current state:** source versions match. However, `~/.m2` has no installed `SAUDI_3.039.00.0_SFC` (only a failed
  `.lastUpdated`), so a Custom-only build cannot resolve its parent until Country is installed.

**B1. Version model (per profile, brokerage-neutral)**
- Profile setting `versionCheck`:
  - `ownVersion`: XPath-like path in the tier root `pom.xml`. Default `project/version`.
  - `parentRef`: default `project/parent/version`, plus `project/parent/artifactId` to identify the lower tier.
  - `enabled` (default on).
  - These defaults suit SFC. Another brokerage can point the paths at a property instead, e.g.
    `project/properties/core.version`.
- New `src/lib/pom.ts`:
  - Parse the root POM with DOMParser.
  - Resolve `${prop}` recursively. A tier sees its own `<properties>` plus those inherited from the lower tier's root
    POM, following the parent chain the way Maven does.
  - A missing property is left unresolved and flagged as such.
  - Output per tier: `{groupId, artifactId, version, parent?: {artifactId, version}, file, line}`.
- New `src/lib/versions.ts`, `checkVersions(profile, selection)`:
  - **Source mismatch:** the upper tier's parent version ≠ the lower tier's resolved own version. This is checked only
    for links where both tiers are in the run.
  - **Missing in ~/.m2:** the lower tier is not in the run, and the upper tier's parent version is not installed. The
    check is `~/.m2/repository/<groupId path>/<artifactId>/<version>/<artifactId>-<version>.pom`. The `.m2` path is a
    setting, defaulting to `%USERPROFILE%\.m2\repository`.
  - **Stale install (warning):** the lower tier's installed POM is older than its last source commit, or than the
    `pom.xml` mtime.

**B2. Pre-run popup**
- On Run, `checkVersions` runs first. If it finds an issue, a modal dialog opens. For each issue it shows:
  - the link, e.g. `COUNTRY → CORE`;
  - what was expected and what was found;
  - the file and line, e.g. `sa_x_ntpoms/pom.xml:49`;
  - a **suggested fix**: "Set COUNTRY parent version to `3.005.00.0_SFC` (CORE's current version)". For a missing
    `.m2` artifact the suggestion is: "Include CORE in this run" (with a one-click "Run from CORE"), or "Install CORE
    first".
- Buttons:
  - **Copy fix**: copies the file, line and new value.
  - **Open file**: copies the path. Opening an editor would need a new capability; that is deferred.
  - **Run anyway**.
  - **Cancel**.
- The tool never edits POMs (user decision, 2026-11-14). Fixes are only suggested and copied.
- **Gate (revised):** only error-severity issues (source mismatch, missing in `.m2`) open this popup. Warnings such
  as a stale install never block; when the popup opens for an error, the warnings are listed after the errors.
- The dashboard "Versions" status line was replaced by a **GIT CHECK** button (see B3).

**B3. Git status per tier**
- New `src/lib/git.ts`, read-only. Per tier it gets:
  - the branch (`git branch --show-current`)
  - the dirty state, split into tracked changes and untracked files (`git status --porcelain`)
  - ahead/behind the base branch (`git rev-list --left-right --count HEAD...origin/<base>`), using cached refs only
    and **no fetch**
  - the HEAD short hash and date (`git log -1`)
- **Capability change:** add the `rev-list` and `status --porcelain` arg validators to the scoped git entry, keeping it
  read-only.
- Profile setting `baseBranch` (SFC default `development_sfc`), with an optional per-tier override.
- Tier cards show the branch, dirty count and ↑ahead ↓behind. They refresh in the background on focus and after a run.
- **GIT CHECK button** (outlined, RefreshCw icon that spins while checking) on the dashboard. It runs git status for
  all tiers plus the version checks for the current selection, then opens a details popup with:
  - per tier: branch, changed/untracked counts, ↑ahead ↓behind, HEAD short hash and date;
  - the version chain: each tier's resolved version and its parent link (OK or mismatch);
  - all issues (errors and warnings) with Copy fix buttons;
  - a single OK button.
- **JIRA/ticket mismatch warning: removed by the user's decision** (`ticketPattern`, `extractTicket` and
  `ticketMismatch` are gone; old stored `ticketPattern` values are ignored).
- **Compact tier cards:** the DURATION and TESTS tiles are gone. Elapsed time shows inline next to the status badge
  (e.g. "RUNNING · 2:14", "PASSED · 4m 12s"). Test failure details stay in the TestDigest panel.

### Phase P: build performance (P1 to P6 implemented 2026-11-14, awaiting the user's try-out; before C)

**Status and deviations (as built):**
- All options are opt-in. With defaults the commands are identical to before: no `MAVEN_OPTS`, no `-T`, no `-pl`, clean on.
- **P1:** `-pl !A,!B` is passed as two args (`-pl`, `!A,!B`) using the module directory names from `<modules>`.
  Per-tier `skipModules` is edited in Settings → Performance (checkbox list read from the tier's root pom, profile
  `<profiles>` modules ignored). The run screen has the "Skip packaging" switch (per run, not persisted, disabled when no
  skip modules are set). The SFC seed is applied only to the profile with id `sfc`, and only when the field is missing.
- **P2:** `mavenOpts` goes into the process env as `MAVEN_OPTS` (only when non-empty; not used for `java -version`).
- **P3:** per-tier `threads` (off, 2, 4, 1C) adds `-T n`; labelled experimental.
- **P4:** per-mode `clean` (default true) in Settings → Build commands; off drops `clean` from the base goals
  (Custom mode always keeps the base goals as they are).
- **P5:** `src/lib/reactor.ts` parses the Reactor Summary into `tiers[].modules` in run.json (name = first word of the
  row, status, seconds; `s`, `mm:ss min` and `h:mm:ss h` times). History detail has a "Module times" panel per tier with
  deltas. The tier cards show "last 2m 39s". Deviation: "comparable" means same profile, same mode and the same tier
  command (the stored command already includes skip packaging, `-T` and clean), which is stricter than profile/mode/tiers.
  Runs also record `skipPackaging` in run.json.
- **P6:** `@tauri-apps/plugin-os` exposes no memory total and `navigator.deviceMemory` is capped at 8, so no plugin was
  added (no Rust or capability change). The CPU count is detected; RAM is typed by the user (`ramGb`, used for the
  MAVEN_OPTS suggestion buttons).

**Facts** (from a scout of the SFC workspace, 2026-11-14):
- **Machine:** 12 logical CPUs (i7-1255U), 15.6 GB RAM, NVMe SSD.
- **No tuning set:** no `MAVEN_OPTS`, no `.mvn/`.
- **Every build is serial and full:** the module times add up to the total, and `clean` forces a full recompile.
- **Fast run timings** (`clean install -DskipTests -o`):

  | Tier | Total | Slowest modules |
  |---|---|---|
  | Core | 159 s | OMSPkg 45 s (EAR + jacoco merge/report), RMS 28 s, Utility 21 s |
  | Country | 100 s | CountryPackage 32 s, CountryUtility 16 s |
  | Custom | 98 s | CustomUtility 24 s, CustomIntegrationTestWeb 14 s, CustomPackage 13 s |

- **Leaf packaging modules:** nothing in any tier depends on OMSPkg, PostIntegration, CountryPackage, CustomPackage
  or CustomIntegrationTestWeb, so these can be skipped in dev loops. Skipping them saves about 30 % in Core and
  Country.
- **Reactors are narrow:** Core is width 2 over 12 levels. Country and Custom are width 5–6 at the base. The best
  gain from `-T` is about 10–20 %, and it is unverified. The risk comes from jacoco merge and the in-house
  log-linenum plugin.
- **Out of scope for the tool** (the user can do these themselves; the tool never edits POMs):
  - upgrading the compiler plugin from 3.1
  - removing the `MaxPermSize` argLine
  - Defender exclusions for `D:\PROJECTS` and `~/.m2`, which need admin and may be a worthwhile gain

**P1. Skip modules per tier (biggest win)**
- Each tier gets a `skipModules: string[]` setting. The UI picks the modules from the tier's root `<modules>` list
  (via pom.ts).
- The run screen gets a "Skip packaging" switch (per run, default off). When it is on, it adds
  `-pl !A,!B` for that tier.
- The SFC seed proposes OMSPkg and PostIntegration, CountryPackage, and CustomPackage and CustomIntegrationTestWeb.
- The command preview shows the result.
- Warning text: no EAR/WAR is produced, so this is not for deploy builds.

**P2. Maven JVM options**
- Global `mavenOpts` setting, default empty, passed as the `MAVEN_OPTS` env var.
- Suggested presets from detected RAM, e.g. `-Xmx4g -XX:+UseParallelGC`.
- This matters most for Country with `-DforkCount=0`, because its tests run inside Maven's JVM.

**P3. Parallel threads**
- Per-tier `threads` setting: off, 2, 4 or 1C. Default is off.
- When set, the tool adds `-T n`.
- Label it experimental. The log interleaves under `-T`.

**P4. Clean toggle**
- Each build mode gets a `clean: boolean`.
- For Fast, the user may switch it off for an incremental build, which carries a risk of stale classes; show a
  hint about this.

**P5. Measure**
- Parse the Maven "Reactor Summary" from each tier log into `run.json` as `modules: {name, status, seconds}[]`.
- History detail shows the per-module times and the change against the previous comparable run (same profile,
  mode and tiers).
- The dashboard shows a "last time" duration for each tier card.

**P6. Machine info**
- Detect the RAM and logical CPU count, using `navigator.hardwareConcurrency` and a JS-side estimate (or plugin-os
  if needed).
- Show them in Settings → Performance next to the suggestions.

### Phase C: faster builds (C1 and C2 implemented 2026-11-14, awaiting the user's try-out)

**C1. Module-level runs (done)**
- Run screen: a "Modules" row with a compact `CORE: All` button per selected tier (`ModuleSelect`). It opens a checklist of the
  tier's root pom `<modules>` (via `readModules`). The selection is per run and not saved; "Also make" (`-am`) is on by default.
- Picked modules give `-pl A,B -am` for that tier. They replace Skip packaging for that tier, so only one `-pl` is ever emitted
  (`perfArgsFor` in `maven.ts`). The command preview reflects it. `-am` resolves inside the tier only; lower tiers still come from `~/.m2`.
- run.json records `modules` and `alsoMake`; History "Rerun same" restores them. Switching profile clears the selection.

**C2. Single test runner (done)**
- `reports.ts` `testArgs()` is the one source of the test command: `-B -pl <module> test [-o] [tier extraArgs] -Dtest=Class#method
  -DfailIfNoTests=false` (IT: `verify <IT mode args> ... -Dit.test=...`). "Copy rerun" now uses it too, so both stay identical.
- Run-a-test form (now on the Tests page, see UI navigation: tier, module, Unit/IT, class or `Class#method` with autocomplete from
  `<module>/src/test/java`, read-only readDir, depth cap 14) and a "Run" button per failed test in TestDigest (live Tests page only).
- Runner: `RunOptions.argsOverride` (per tier) replaces the built args. It runs as a single-tier run, mode `test`, with the normal
  log, history, digest, notification and version gate (single tier: only the missing-`.m2` parent check applies).
  History records `argsOverride`; Rerun same replays it.
- IT args come from the first build mode whose args look like an IT profile (`-P...integration` or `-P...IT`).

**C3. Offline fallback: removed (user decision, no benefit).**
**C4. Smart build from `git diff`: removed (user decision, no benefit).**

**Smart build suggestion (implemented 2026-11-14; replaces the removed C4 idea as a suggestion only, never automatic).** `SmartBuildPanel.tsx` on the Build page, logic in `lib/smartBuild.ts`.
- Per tier: changed files = `git diff --name-only <HEAD of the last successful full build> HEAD` (new read-only gate action `diff-names`, capability `git-diff-names`; needs `cargo check` / restart) plus uncommitted tracked files (`status --porcelain`). Each tier result in run.json now stores `head` (full HEAD when the tier build started). Runs without it, test-only runs, module-limited runs and a different tier path never count as a baseline; no baseline or a git failure = UNKNOWN (suggested).
- Files map to root `<modules>` entries by path prefix; files outside all modules (root pom) mean the whole tier.
- Downstream rule: the first changed/unknown tier and every tier above it are suggested (Core -> all, Country -> Country+Custom, Custom only -> Custom). Apply preselects the tier selection; the switch "Also pick changed modules" also fills the module picker (-pl, -am), off by default because same-tier dependents are not rebuilt.

### Phase D: insight and polish

10. [x] Build-time trends chart, from run history (done: `BuildTrendChart.tsx`, hand-rolled SVG at the top of History; stacked
    per-tier bars plus a total line; filters profile, mode, last N and only-passed; hover tooltip, click opens the run).
11. Log/report zip export for a run.
12. [x] Command palette, Ctrl+K (done: `CommandPalette.tsx` on shadcn `command`/cmdk; navigation, run, git, workspace, tests, log
    and misc groups; runs go through `attemptStart`; lazy test-class search; a quiet search button in the top bar).
13. Artifact view: the WAR/EAR outputs per tier, with size and time.
14. Run queue / scheduler.
15. Pre-commit check preset.
16. Light/dark theme toggle. Low priority: the UI is designed dark-first.

### Phase R: release build (implemented 2026-11-14; R7/R8 redesign implemented the same day; not yet exercised end to end)

**Status of the R7/R8 redesign** (`pnpm build` and `cargo check` pass; awaiting the user's try-out):
- **Release page.** The landing is a table of earlier releases (label, type, date, status, duration, branch, artifact); a row opens the
  release's detail (steps, paths with copy buttons, ticket table, Resume). **NEW RELEASE** asks for MAIN or HOTFIX and opens the
  **Create release** view: Release info (label prefilled from `labelTemplate`, last label prefilled from the previous record or note), Branches,
  Checks, then the run (timeline, live log, failure decisions as before) and the Release note.
- **Checks block** on: a tier not on the required branch, uncommitted tracked changes, unpushed commits (ahead), behind the upstream,
  no upstream, version-chain errors and destination problems. Untracked files only warn. "Behind" is the last fetched state: the release
  flow **never fetches**; its only git write is the confirmed `checkout` of an existing local branch. A resume only warns on dirty/ahead/behind (a fix is expected), but the branch still blocks.
- **Release note.** `releaseNote.ts` (pure: subject parsing, mapping, grouping by JIRA ID, mergeRows), `noteGen.ts` (ranges, JIRA summaries, file
  I/O), `noteDoc.ts` (docxtemplater + pizzip, history read-back). Range per tier: the previous release's recorded HEAD, else the newest `REL`
  commit, else a manual pick (picker of the last 50 commits). Titles are JIRA summaries only; without JIRA the commit title is used and a
  "Retry JIRA" button appears. The table is saved into the release record (Save) and can be edited later.
- **Template.** `src/assets/release-note.template.docx` was made once from the user's filled note (styles, header, footer kept). Placeholders:
  `{label} {lastLabel} {client} {baseline} {branch} {coreVersion} {countryVersion}`; row loops `{#history}{date} {version} {description} {author}{/history}`,
  `{#newFeatures}`, `{#changed}`, `{#removed}`, `{#defects}` (each `{reference} {description}`). Overridable in Settings > Release > Evidence / Templates.
- **Layout.** `<dest>\<label>\` holds the EAR (built name), `<label>.docx` and `evidence\` (evidence documents and the step logs). The label drives the
  folder and the note name. The path template tokens are `{dest} {label} {version} {date} {profile} {prop:Name}`.
- **Settings.** Per profile: `release.mainBranch` per tier (SFC `development_sfc`), `hotfixPattern` (`*-hotfix`), `labelTemplate`, `note.*` (template path,
  Core/Country environment line templates, type map, excluded types, type priority). Global: `releaseAuthor`. All migrated leniently in `normalizeSettings`.
- **Records** gain type, label, lastLabel, per-tier branch and full HEAD (`head`, the next boundary), `destDir`, `noteEnv`, tickets, ranges, `notePath`, `noteTemplate`.
  Older records load as MAIN with the version as label.
- **Capabilities.** New read-only git entries: `git-rev-parse-upstream`, `git-rev-list-up`, `git-log-range`, `git-log-recent`, `git-log-grep`; plus `shell:allow-open` for the JIRA links.
- **Build page.** Tier cards show only the branch name; the GIT popup keeps the full detail.

**Status:** R1 to R6 and Resume are implemented (`pnpm build` and `cargo check` pass). Where the build differs from the spec below:
- Release record and evidence live in `releases/<version>-<ts>/` (`release.json`, `evidence-<id>.pdf|docx`, `logs/`), not in `runs/`.
  Each step is a normal run folder in `runs/` tagged with `release` in run.json; History hides those and lists the release as one expandable row.
- Evidence is a PDF (jspdf) and/or Word (docx) document generated in TypeScript, not `evidence.md/html`. No surefire XML copy and no zip;
  the result blocks (Results / Tests run, Reactor Summary, BUILD, Total time) come from the step log, and the full step logs are copied.
- Steps run with exact args via `argsOverride` (`releaseArgs`: clean forced on, no `-pl`, no `-T`; tier extra args and offline kept).
- Free disk space is not checked (the webview cannot read it without a new shell permission).
- "Package anyway" needs an artifact whose mtime is after the release started. An existing file at the destination is never overwritten
  (a timestamp is added to the new name). The user name comes from the home folder name.
- Resume works from the saved record (also after a restart): it reruns the first step that did not pass and was not accepted.
- R6: `tauri-plugin-persisted-scope` plus `fs:allow-copy-file` (APPDATA only). The destination folder is picked with the dialog with
  `recursive: true`, which adds it to the runtime fs scope; the existing mkdir/write-file/remove permissions then work there. No blanket write scope.

**Original spec:**

**Goal:** one action that produces a release:
1. Run the unit tests, then the L1 integration tests, for each tier in order: CORE → COUNTRY → CUSTOM.
2. Collect test evidence.
3. Copy the CUSTOM EAR to a configured folder.

**Decision: Release is its own feature (a sidebar page with a Start button), not a preset and not a tick box on Build.**
- A preset only fills in run options. A release has things a preset can't express:
  - several runs in sequence;
  - gates (preflight checks);
  - evidence collection;
  - an artifact copy;
  - a single combined result.
- A tick box on Build would mix two very different workflows on one screen.
- The engine behind Release is a generic **pipeline (run queue)**. The run queue from Phase D (item 14) therefore comes
  for free, and presets can be added on top later.

**Facts** (SFC):
- Unit = `clean install` (surefire runs).
- L1 = `clean install -PIntegrationTestL1`. That profile sets surefire `skipTests=true`, so the unit and L1 tests need
  two separate runs per tier.
- The EAR is `sa_sfc_ntpoms/CustomPackage/target/${CustomPackage_V}.ear`, e.g. `DFNNTPOMS_SA_SFC_X_3.090.00.0.0.ear`.
- Upper tiers resolve lower tiers from `~/.m2`. The `install` in each step therefore keeps the chain consistent.

**R1. Pipeline engine** (`src/lib/pipeline.ts`)
- A pipeline is an ordered list of steps. Each step is one tier with one build mode and optional extra args.
- The steps run one after another through the existing runner, reusing the same spawn, log, cancel and digest.
- Stop on the first failure.
- One pipeline record, `runs/<ts>/pipeline.json`, holds the per-step status, durations and links to each step's run
  folder.
- Cancel kills the current step and marks the rest as skipped.
- **Resume from failed step:** after fixing the problem, the pipeline continues at the failed step instead of
  starting over.
- Notification when the pipeline ends.

**R2. Release definition** (per profile, Settings → Release)
- Steps, default:
  1. CORE Unit
  2. CORE L1
  3. COUNTRY Unit
  4. COUNTRY L1
  5. CUSTOM Unit
  6. CUSTOM L1

  They are editable: reorder, remove, and choose the mode per step from the configured build modes.
- Forced for a release:
  - `clean` is on;
  - no skip packaging;
  - no module filter;
  - no `-T`.
  - The tier's extra args still apply (e.g. Country `-DforkCount=0`).
- **Offline:** follow the global setting. Should a release build online? (Open question.)
- **Artifact:**
  - tier = CUSTOM, module = `CustomPackage`, pattern `target/*.ear`. The tier, module and pattern are configurable, so
    it stays brokerage-neutral.
  - Taken from the last step that produced it.
- **Destination folder:** chosen with the folder picker.
- **Naming:** keep the original name, or add a timestamp suffix. The tool never overwrites without asking.

**R3. Preflight checks** (shown as a checklist before Start)
- Errors that block the start:
  - versions match across the tiers (the Phase B check);
  - the destination folder is set and writable;
  - no run is in progress.
- Warnings that ask for confirmation:
  - uncommitted changes in any tier;
  - a tier is behind its base branch;
  - the tiers are on different branches;
  - free disk space is low.
- The release records the git state (branch, HEAD hash, dirty flag) per tier in the evidence.

**R4. Evidence**
- For each step, collect:
  - the step log;
  - the surefire and failsafe XML reports (`target/surefire-reports`, `target/failsafe-reports`, per module);
  - the parsed digest (counts and failures).
- Folder layout: `releases/<version>-<ts>/` in app data, with `<tier>-<mode>/` per step.
- Summary in `evidence.md` and a matching self-contained `evidence.html`:
  - release version (from Custom's resolved POM version), date, user, profile and JDK;
  - per-tier git state and versions;
  - a step table with status, duration and tests run, failed and skipped;
  - the final EAR name, size and SHA-256.
- Optional zip of the evidence folder.
- Copy the evidence next to the EAR in the destination: `<dest>/<version>/<ear>` plus `<dest>/<version>/evidence/`.

**R5. Release page (sidebar, Rocket icon)**
- Release config summary, with Edit linking to Settings → Release.
- Preflight checklist.
- **START RELEASE** button, with a confirm that shows the estimated duration from history.
- Progress as a vertical timeline of the steps: the current step expands into the live log (shared LogViewer); finished
  steps show duration and test counts.
- At the end, a result panel with:
  - the EAR path (copy, open folder);
  - links to the evidence;
  - "Resume from failed step" if a step failed.
- Release history: the History page lists pipelines as one row that expands into its steps.

**R6. Permissions: copying outside app data**
- Today fs write is limited to `$APPDATA`. Writing the EAR and the evidence to the destination folder needs more.
- Recommended: the dialog plugin adds the folder the user picks to the fs scope at runtime. Add
  `tauri-plugin-persisted-scope` (a Rust plugin registration only) so the grant survives restarts.
- Add only the fs `copy-file`, `mkdir` and `write-file` permissions. They then apply only within the user-picked
  folder; no blanket write.

**Decisions** (user, 2026-11-14)
1. **Evidence.** The evidence is the Maven output of each step, which shows `BUILD SUCCESS`, the Reactor Summary and
   the test results. The document holds:
   - the summary table;
   - for each step, its result block: the test "Results :" / "Tests run" lines, the Reactor Summary, BUILD
     SUCCESS/FAILURE and the total time;
   - the full log attached or referenced.

   The format is configurable: **PDF**, **Word (.docx)**, or both. Generate it in TypeScript (`jspdf` and `docx`
   packages), not Rust.
2. **No preflight service checks.** L1 uses an in-memory H2 database.
3. **Offline.** A release follows the offline setting (`-o`, the default).
4. **Destination.** Configurable and outside the app folder, using the R6 approach (a user-picked folder plus
   persisted scope). The path template is configurable, default `{dest}\{version}\`, with tokens `{version}`,
   `{date}`, `{profile}`. It holds the EAR and the evidence document(s).
5. **Release anyway.** It is allowed.
   - When a step fails, the user can choose **Continue anyway** (run the remaining steps) or **Package anyway**
     (skip to the artifact copy, if the EAR exists). Packaging anyway needs the EAR to have been built in this
     release: either the CUSTOM Unit step passed, or another step produced the EAR.
   - Either choice needs a short reason.
   - The evidence and the release record are then marked **RELEASED WITH FAILURES**, with the reason and the failed
     steps listed at the top.

**R7. Changes after the first build** (user, 2026-11-14; implemented, see the status above)

- **Destination folder name.**
  - Releases go into a folder named like `DFNNTPOMS_SA_SFC_X_3.090.07.0`, which is `${CustomOMS_V_Prefix}${Custom_V}`
    from `sa_sfc_ntpoms/pom.xml:8-9`.
  - The path template gains **POM property tokens** `{prop:Name}`, resolved from the artifact tier's root POM.
  - The SFC seed template becomes `{dest}\{prop:CustomOMS_V_Prefix}{prop:Custom_V}\`. The existing tokens stay.
- **Release types: MAIN and HOTFIX.** These replace "all tiers on `development_sfc`".
  - Settings → Release: per tier, a **main release branch**, which is configurable.
  - At Start, the user picks the type:
    - **MAIN:** preflight requires each tier to be on its configured release branch. Being on a different branch is an
      error.
    - **HOTFIX:** the user picks the branch per tier from the local branches. Preflight checks that each tier is on
      the picked branch. Hotfix branches look like `DFNNTPOMS_SA_SFC_X_3.090.00.0-hotfix`, and the list can be
      filtered by a configurable pattern.
  - The base-branch "behind" warning compares against the selected branch's upstream, not against `development_sfc`.
  - The release record and the evidence state the type and the branches.
- **Release note step (new stage after the tests and before packaging).**
  - **Commit format, from the repos:**
    `TYPE | JIRA-ID | Title | AREA | [L] | description`, with irregular spacing.
    - Types seen: BUG, NEW, CHG, FIX, TEST, REL.
    - Release commits look like `REL | NTPSFC-17068 |SFC QA Release| SFC | version increment`.
  - **Range:** per tier, run `git log --no-merges <lastREL>..HEAD`, where lastREL is the newest commit whose subject
    starts with `REL` (`git log --grep '^REL' -n 1`). If none is found, ask the user for a starting commit.
  - **Parsing:**
    - split on `|`, trim each part;
    - TYPE is upper-cased;
    - JIRA ID matches `[A-Z][A-Z0-9]+-\d+`;
    - Title is the third field.
  - **Mapping and filtering:**
    - The type mapping is configurable. Default: BUG→BUG, FIX→BUG, NEW→NEW, CHG→CHG.
    - TEST, REL and merge commits are excluded by default.
    - Unparseable commits are listed for review, not dropped silently.
  - **Grouping:** group by JIRA ID across all tiers. Each entry gets:
    - its type; if the commits disagree, use a priority setting, default NEW > CHG > BUG;
    - its title, from the most recent commit;
    - its **impact area**: the set of tiers (CORE / COUNTRY / CUSTOM) whose repo contains commits for that ID. The
      tier is the source, not the free-text AREA field, which is inconsistent (SA, SFC, Custom, Country).
  - **Review:** the Release page shows an editable table of the entries before the document is generated. The user
    can edit the type, title and impact, exclude rows, and add rows.
  - **Output:** a release note document, also in the destination folder.
  - Read-only git only: `log` with `--grep`/`--format` and a commit range. This needs the git capability validators
    extended for `log --no-merges --format=... <range>` and `log --grep=^REL -n 1 --format=%H`; run `cargo check`.
- **Word templates (answer: yes).** The user supplies a `.docx` template with placeholders, and the tool fills it with
  `docxtemplater` (pure JS, offline).
  - Example placeholders:
    - `{version}`, `{date}`, `{type}`, `{status}`
    - loops `{#steps}{tier} {mode} {status} {duration}{/steps}`
    - `{#tickets}{type} {jira} {title} {impact}{/tickets}`
  - Templates are configurable separately for the **evidence** and the **release note**.
  - If no template is set, use the built-in layout.
  - PDF output from a Word template is not possible without Word or LibreOffice. With a template, the output is
    `.docx` only, and the built-in PDF stays available.
  - Settings shows the list of available placeholders, and offers "Download sample template".

**R8. Decisions after reviewing the user's template** (`DFNNTPOMS_SA_SFC_X_3.090.03.0.docx` in the repo root, 2026-11-14)

- **Main release branch:** `development_sfc` for now; it will become `master_sfc` later. This is a per-tier setting.
- **Output layout:**

  ```
  <dest>\DFNNTPOMS_SA_SFC_X_<Custom_V>\
    <ear>                                       the EAR
    DFNNTPOMS_SA_SFC_X_<Custom_V>.docx          the release note
    evidence\                                   evidence docs plus the step logs
  ```

  The folder and release-note names use `{prop:CustomOMS_V_Prefix}{prop:Custom_V}`.
- **What the template looks like.** It is a *filled* previous release note, not a placeholder template. Its sections:
  1. A title block with the release label.
  2. **Revision History** table: Date (dd/MM/yyyy), Version, Description, Author. One row is appended per release.
  3. **Client / Baseline / Branch**, e.g. SFC / – / –.
  4. **Last Release Label Number** and **Release Label Number**.
  5. **Third party** table (static) and **Build Environment**: the Core version
     (`DFNNTPOMS_X_X_X_3.005.02.0_SFC (Core)`), the Country version, and a static watchdog entry.
  6. Sections 2–5, each a table with columns Reference | Description:
     - New Features ← NEW
     - Features Changed ← CHG
     - Features Removed (usually "-")
     - Defects Fixed ← BUG/FIX
  7. Known Defects (static or "-") and JBOSS Configurations (static).

  There is **no impact-area column** in the release note. The impact (tiers) is kept in the review table and the
  evidence only.
- **Descriptions come from JIRA summaries, not commit titles.** For example:
  `NTPSFC-17171 [NTP-SFC] [OMS] System Allows Cross-Currency GTN Beneficiary Transfers Through the Backend`.
  - The commit title is only a fallback. The review table lets the user edit or paste summaries.
  - **JIRA lookup is implemented as a service** (`src/lib/jira.ts`: `testConnection()`, `getIssues(keys)`; the release-note
    generator does not use it yet), and Settings → Integrations → JIRA exists (base URL, account email, API token, Test connection,
    Look up issue).
    - JIRA Cloud, Basic auth `email:apiToken`. Search is `POST /rest/api/3/search/jql` (falls back to `/search` on 404/410), batches of 50,
      15 s timeout, in-memory session cache; missing or inaccessible keys come back with `found: false`.
    - Requests go through `@tauri-apps/plugin-http` (no webview CORS); the capability allows only `https://*.atlassian.net/*`.
    - **The token is never in `settings.json`.** It is stored in the Windows Credential Manager (entry "OMS Forge" / `jira-api-token`)
      by four small Rust commands in `lib.rs` (`keyring` crate; `tauri-plugin-keyring` is 0.1.0 and not maintained, so it was not used).
      The UI can only set, delete or test for it; it is read only inside the request function and never logged.
    - `settings.jira = {baseUrl, email}`, migrated in `normalizeSettings`; `baseUrl` is seeded with the DirectFN site.
- **Generation approach:** make a placeholder copy of the user's document once, `release-note.template.docx`, keeping
  all styles, headers and footers. Fill it with `docxtemplater` (pizzip).
  - Loops: `{#history}`, `{#newFeatures}`, `{#changed}`, `{#removed}`, `{#defects}`, `{#known}`.
  - Scalars: `{label}`, `{lastLabel}`, `{client}`, `{coreVersion}`, `{countryVersion}`, and so on.
  - Static parts stay as they are.
  - Revision history: read the history rows from the **previous release's note** (the newest
    `<dest>\*\<prefix>*.docx`, or the picked file), then append the new row (date, label, "", author from settings).
    The table therefore keeps growing release by release.
  - The template path is a setting; the built-in placeholder template ships with the app.
- **Commit range per tier (no reliable REL commit, e.g. no Core changes).** Use the first that applies:
  1. **Recorded boundary.** Every completed release stores each tier's HEAD hash in its record. The next release uses
     `<recordedHead>..HEAD`. This is exact, and works even when a tier had no changes: an empty range means no rows.
  2. **First release with the tool (no record).** Use the newest commit whose subject starts with `REL` in that tier,
     shown for confirmation.
  3. **Manual.** The review step shows each tier's start commit, with a picker listing the last 50 commits
     (hash, date, subject), so the user can correct it.

  If a tier has no commits in its range, it contributes nothing. That is fine, and it is shown as "no changes".
- **Labels.**
  - Last Release Label = the previous release record's label. On the first run, the user enters it, pre-filled from
    the previous note's "Release Label Number".
  - Build Environment Core/Country versions = the resolved POM versions of those tiers, formatted as in the template.
    The Core and Country label formats are settings: `{prop:...}` templates per tier.

**Build order:**
1. R1 + R2: engine and settings.
2. R5 basic: page, start/stop and timeline.
3. R4: evidence.
4. R6: artifact copy.
5. R3: preflight.
6. Resume.

**Out of scope:** git commit/push, deployment/Ansible, database access, code signing (for now).

## Phase MCP: build feedback for Claude Code (phase 1 implemented 2026-11-14)

Goal: Claude Code, working in the OMS workspace, gets build and test results from OMS Forge without copy/paste.

- **Flow.** Claude changes code, asks the user to run the build in OMS Forge, then calls `wait_for_run`, which blocks until the run finishes and
  returns the summary with the failures. The server is read-only and cannot start builds.
- **Server** `mcp/` (package `oms-forge-mcp`, pnpm workspace member; TypeScript, `@modelcontextprotocol/sdk`, `zod`; `pnpm --filter oms-forge-mcp build` -> `mcp/dist/index.js`).
  Claude Code launches it over stdio (`node <abs>\mcp\dist\index.js`); the app need not be running. It reads the app data folder
  (`%APPDATA%\com.msb.omsforge.app`, override with env `OMS_FORGE_DATA`) and never writes. Tools: `last_run`, `list_runs`, `run_failures`,
  `test_failures`, `wait_for_run`, `release_history`, `workspace_info` (no secrets, no JIRA data). Output is capped (about 14 000 characters).
- **App side** (`src/lib/summary.ts`, written by `RunRecorder`): `runs/<id>/summary.json` at start, on every tier change, on a 10 s heartbeat and at the end;
  `live.json` in the data root points at the active run (`runId, dir, status, startedAt, updatedAt`). A "running" summary without a fresh
  heartbeat (60 s) is reported as interrupted. Older runs without a summary are read from `run.json` (no errors or traces).
  summary.json: `runId, dir, workspace, mode, selection, status, startedAt, endedAt, durationMs, javaVersion, release?, tiers[]`; a tier:
  `tier, role, label, path, status, exitCode, durationMs, startedAt, reason, command, crashed?, errors? (compile errors file:line + message, then
  other [ERROR] lines; failed tiers), tests? {run, failures, errors, skipped}, failedTests? (class, method, module, kind, source, message, trace)`.
- **MCP detail** (Integrations -> MCP): server file status, editable path (`settings.mcp.serverPath`; empty means derived from the dev location,
  `<repo>\mcp\dist\index.js`), the `claude mcp add` command and a `.mcp.json` snippet (copy only; OMS repos are never written), the tool list,
  the data folder, and "Copy last failure for Claude" (markdown digest, manual fallback).
- **Phase 2 (implemented 2026-11-14; `pnpm build` and `cargo check` pass, not yet exercised with Claude Code): MCP served by the app over localhost HTTP, with build requests.**
  - **Rust bridge** `src-tauri/src/mcp.rs` (thin; crate `tiny_http`): `mcp_start(port)` / `mcp_stop` / `mcp_reply(id, body)`. POST `/mcp` on `127.0.0.1:<port>` (default 47821), JSON-RPC in and
    out as `application/json` (no SSE). It rejects a Host other than 127.0.0.1/localhost and any Origin other than absent or `null` (403), and a missing or wrong
    `Authorization: Bearer` (401; token in the credential store as `mcp-token`, read per request). It emits `mcp-request {id, body}` to the webview and waits for `mcp_reply`
    (30 s; 30 min for `wait_for_run` and `request_build`); notifications get 202. Started by the frontend only when `settings.mcp.enabled`.
  - **TS** `src/lib/mcp/`: `protocol.ts` (initialize, ping, tools/list, tools/call), `tools.ts`, `runData.ts` (port of the stdio server's reads), `store.ts` (status, last 50 requests, pending
    approval, "allow 30 min"), `token.ts`, `useMcpServer.ts` (lifecycle), `attention.ts` (notification and window to front). `McpApprovalDialog.tsx` is the prompt.
  - **Tools:** the phase 1 read tools plus `get_build_status`, `request_build({mode, tiers?, modules?, reason})` and `cancel_build`. `request_build` validates the mode against the configured build
    modes, tiers (all, one, or the last tiers in order) and modules against the tier's root pom, then asks in the app (or auto-approves, or within "Allow for 30 min"). Denied returns "denied by user";
    a running build or release returns "busy". It runs through the normal path (pre-run version check, log, history, notification, Stop button) and returns the same summary, failures and failing
    tests as `wait_for_run`. A version-check error is returned to Claude instead of opening the popup. `cancel_build` stops only a build Claude requested.
  - **Settings** `mcp: { enabled, port, autoApprove, serverPath }` (migrated; `serverPath` is the stdio fallback's path). MCP page: Enabled, Port, Auto-approve, status, the registration command
    (token masked, full text on copy), Regenerate token, recent requests, tool names and the stdio fallback line. The stdio `mcp/` package stays as a read-only fallback for when the app is closed.
  - **Capabilities:** `core:window:allow-show`, `allow-unminimize`, `allow-set-focus` (events are in `core:default`).

## Workspaces: shared defaults + overrides (implemented 2026-11-14)

- `settings.defaults: ProfileDefaults` (jdkId, versionCheck, baseBranch, per-tier extraArgs/baseBranch/skipModules/threads, release). A workspace is
  `{ id, name, tiers: {path, label}, overrides: DeepPartial<ProfileDefaults> }`; required: name and three paths. Objects merge, arrays replace.
- `resolveProfile(settings, id?)` returns the merged legacy-shaped `Profile`; `getActiveProfile` and `profileByName` use it. All build, release,
  preflight, pipeline and version-check code reads that, so its logic is unchanged.
- Migration (no `defaults` stored): the active (else first) profile's fields become the defaults; each profile keeps only differing fields as overrides
  (random step ids ignored). Stored data is re-normalized and the overrides re-derived on every load.
- Settings: a scope switch (DEFAULTS or a workspace) in the header. In a workspace scope each field shows INHERITED or OVERRIDDEN with a reset button
  (`Overridable` in `settings/shared.tsx`); editing creates an override. Global settings (Maven, RAM, JDKs, modes, JIRA, git gate, notifications, author) have no badges.
- Add workspace wizard (`WorkspaceWizard.tsx`, from the workspace dropdown and Settings): name, three folders (pom.xml checked), label default = folder name,
  detected suggestions (`lib/workspaceDetect.ts`: EAR module from `<packaging>ear</packaging>` in Custom modules, `{prop:X_V_Prefix}{prop:Y_V}` label templates)
  as checkboxes, and "Copy overrides from" another workspace.
- Deferred: suggesting main branches from git, per-tier label overrides, a country suffix in the detected environment line.

## Artifacts: disk cleanup (reworked 2026-11-14, not yet exercised)

- Page `ArtifactsPage.tsx` (sidebar ARTIFACT, Ctrl+6), logic in `lib/artifacts.ts`. Scan is manual (Scan / Rescan), async, shows progress and can be stopped. `target/` folders are no longer scanned or cleaned.
- Scans only the cleanup root: `<settings.m2Repo><settings.m2CleanupPath>` (seeded `com/dfn/oms`, so `~.m2epositorycomdfnoms`). The group path is editable on the page and in Settings > Local repository (migration in `normalizeSettings`).
- Grouped by version: a version folder is `<root>/**/<artifactId>/<version>/` (holds a .pom). Per version string: artifact count, total size, last modified, SNAPSHOT marker; sort by version (numeric-aware, newest first) or size; expandable rows list the artifacts; paged.
- "Delete selected versions" removes that version folder under every artifact. Confirmation lists versions, folder count and size; disabled while a build or release runs.
- Security: capability `fs:allow-remove` allows `$APPDATA`, `$APPDATA/**` and `$HOME/.m2/repository/com/dfn/oms/**` only. Before every remove `removalProblem` checks: no `..`, strictly inside the cleanup root, never the root, at least `<artifact>/<version>` deep, contains a .pom. A root outside the capability glob (custom repo or group path) can be scanned but not cleaned; the page shows a message.
- Deferred: scanning other profiles, remembering the last scan.

## Run data layout

```
%APPDATA%/com.msb.omsforge.app/
  live.json                     pointer + heartbeat of the active run (MCP server)
  settings.json                 jdks, mavenHome, buildBase, offline, buildModes, profiles (tiers: path/label/extraArgs)
  runs/<yyyyMMdd-HHmmss>/
    run.json                    (release steps also carry `release`) profile, mode, args, selection, javaVersion, status, tiers (path, digest, crashFiles)
    run.log  core.log  country.log  custom.log
    summary.json                structured result for the MCP server (see Phase MCP)
    crash/<tier>/               collected hs_err / dumpstream files
  releases/<label>-<yyyyMMdd-HHmmss>/
    release.json                type, label, steps (with run folders), decisions, git/version snapshot (branch, HEAD), artifact, tickets, note path
    evidence-<id>.pdf / .docx   evidence document(s); logs/<n>-<tier>-<mode>.log copies of the step logs; <label>.docx copy of the release note
  .persisted-scope              folders granted by the dialog (tauri-plugin-persisted-scope)
```

## Project layout

```
src/
  lib/settings.ts     settings model, seeded SFC profile, migrations, store persistence
  lib/maven.ts        arg building from configured modes
  lib/runner.ts       env (JAVA_HOME/PATH), java check, tier chain, spawn, stop-on-fail, cancel
  lib/decode.ts       raw byte → line decoding (UTF-8, cp1252 fallback)
  lib/logstore.ts     batched in-memory log buffer
  lib/runlog.ts       run folder persistence
  lib/reports.ts      surefire/failsafe parsing, rerun commands
  lib/crash.ts        crash detection and collection
  lib/useBuild.ts     React hook wiring the runner to the UI
  lib/release.ts, pipeline.ts, preflight.ts, evidence*.ts, releaseNote.ts, noteGen.ts, noteDoc.ts, useRelease.ts   the release flow (Phase R)
  assets/release-note.template.docx   built-in release note template (placeholders)
  components/release/ Create release view, run sections, release note panel
  components/         TierCard, RunControls, LogViewer, TestDigest, SettingsPage, PathText, status, ui/*
mcp/                  read-only MCP server (own package, builds to mcp/dist)
src-tauri/            plugin registration, capabilities/default.json, icons (source.svg)
```

## Open items

- [ ] `git init` this folder (the user does all commits)
- [ ] Smoke-test the installed (release) build
- [ ] Rebuild the installers after the rebrand (`pnpm tauri build`)
