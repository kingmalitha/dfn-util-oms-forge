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

### Phase C: faster builds

6. **Module-level runs.** Read modules from the POMs, then `-pl X -am` with a module picker per tier.
7. **Single test runner:** pick a test class or method and run it, reusing the digest rerun logic.
8. **Offline fallback:** if `-o` fails on a missing artifact, offer one-click retry online.
9. **Smart build from `git diff`:** pick the changed modules and tiers automatically. This depends on 4 and 6.

### Phase D: insight and polish

10. Build-time trends chart, from run history.
11. Log/report zip export for a run.
12. Command palette (Ctrl+K).
13. Artifact view: the WAR/EAR outputs per tier, with size and time.
14. Run queue / scheduler.
15. Pre-commit check preset.
16. Light/dark theme toggle. Low priority: the UI is designed dark-first.

**Out of scope:** git commit/push, deployment/Ansible, database access, code signing (for now).

## Run data layout

```
%APPDATA%/com.msb.omsforge.app/
  settings.json                 jdks, mavenHome, buildBase, offline, buildModes, profiles (tiers: path/label/extraArgs)
  runs/<yyyyMMdd-HHmmss>/
    run.json                    profile, mode, args, selection, javaVersion, status, tiers (path, digest, crashFiles)
    run.log  core.log  country.log  custom.log
    crash/<tier>/               collected hs_err / dumpstream files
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
  components/         TierCard, RunControls, LogViewer, TestDigest, SettingsPage, PathText, status, ui/*
src-tauri/            plugin registration, capabilities/default.json, icons (source.svg)
```

## Open items

- [ ] `git init` this folder (the user does all commits)
- [ ] Smoke-test the installed (release) build
- [ ] Rebuild the installers after the rebrand (`pnpm tauri build`)
