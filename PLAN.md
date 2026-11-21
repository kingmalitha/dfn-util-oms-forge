# OMS Forge — Plan

OMS Forge (repo folder `oms-builder`) is a desktop tool that builds the DirectFN NewGen OMS three-tier Maven chain:
Core → Country → Custom. It has a modern UI and is brokerage-neutral: tier folders come from a workspace profile.

**Implemented: see [docs/DONE.md](docs/DONE.md).** This file keeps the background, environment, layout and what is still open.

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
- SFC POM facts (scouted 2026-11-14):
  - Core `gbl_x_ntpoms/pom.xml`: version `${OMS_V}` = `3.005.00.0_SFC`, no `<parent>`.
  - Country `sa_x_ntpoms/pom.xml`: parent `OMSNewGenCore` (literal version); own version `${CountryOMS_V}` = `SAUDI_3.039.00.0_SFC`.
  - Custom `sa_sfc_ntpoms/pom.xml`: parent `OMSNewGenCountry` (literal version); own version `${CustomOMS_V}` = `SFC_3.090.00.0`.
  - The only cross-tier links are the two `<parent><version>` literals.
  - Unit = `clean install`; L1 = `clean install -PIntegrationTestL1` (sets surefire `skipTests=true`, so unit and L1 need two runs per tier).
  - The EAR is `sa_sfc_ntpoms/CustomPackage/target/${CustomPackage_V}.ear`.
- Machine: 12 logical CPUs, 15.6 GB RAM, NVMe SSD. Every build is serial and full. Fast timings: Core 159 s, Country 100 s, Custom 98 s.
- Out of scope for the tool (the user does these; the tool never edits POMs): upgrading the compiler plugin from 3.1, removing the `MaxPermSize` argLine,
  Defender exclusions for `D:\PROJECTS` and `~/.m2`.

## Environment (confirmed 2026-11-14)

| Item | Value |
|---|---|
| JDK 8 | `C:\Users\malithab\scoop\apps\openjdk8-redhat\current` (1.8.0_342) |
| Maven | `C:\Program Files\apache-maven-3.8.4` (`mvn.cmd`) |
| Node / pnpm | Node 24.14.0, pnpm 12.4.1 |
| Rust | rustc / cargo 1.100.0 (MSVC toolchain working) |
| WiX | 3.14 (downloaded by `tauri build` for MSI) |

## Tech stack

- **Tauri 2**, with minimal Rust: plugin registration, four keyring secret commands (`lib.rs`) and the MCP HTTP bridge (`mcp.rs`, crate `tiny_http`).
- **React 19 + TypeScript + Vite**, **Tailwind v4**, **shadcn/ui**:
  - preset `b1oVxsfY`, style `radix-sera`, `cn` package
  - flat monochrome near-black UI with square corners
- Plugins:
  - shell (scoped to `mvn.cmd`, `java`, `taskkill /PID n /T /F`, read-only `git` actions, and `explorer /select`)
  - fs (read anywhere, write only under `$APPDATA`; remove also under `$HOME/.m2/repository/com/dfn/oms/**`)
  - dialog, notification, store, http (JIRA, `https://*.atlassian.net/*` only), persisted-scope
- Identifier `com.msb.omsforge.app`, product "OMS Forge", publisher "MSB".
- Installers: NSIS (per-user) and MSI, both unsigned. They are for personal use and shared with teammates on request.
  Signing is not planned; if the tool spreads, Azure Trusted Signing is the preferred route.

## UI navigation

- Icon sidebar with labels (`Sidebar.tsx`), Ctrl+1..9: **Build** (1), **Tests** (2), **History** (3), **Release** (4), **Notes** (5), **Artifacts** (6, label "ARTIFACT"),
  **Apps** (7), **Trace** (8), **Settings** (9, pinned at the bottom). Pages can be switched during a run. Ctrl+K opens the command palette.
- One merged top bar: logo cell, WORKSPACE dropdown (disabled while running), JDK badge, palette button, window controls.
- Build page: tier cards, run controls (mode, selection, modules, skip packaging), Smart build card, live log, "N failed tests · View in Tests" line.
- Apps page: cards for JIRA and MCP (with enable toggles), WinSCP and Email (coming soon). Details are in docs/DONE.md.
- The themed notification popup is a separate borderless window (`index.html?view=notify`).

## Run data layout

```
%APPDATA%/com.msb.omsforge.app/
  live.json                     pointer + heartbeat of the active run (MCP server)
  settings.json                 settings (defaults, profiles/workspaces with overrides, jdks, mavenHome, buildBase, offline, buildModes, jira, mcp, notifications, ...)
  runs/<yyyyMMdd-HHmmss>/
    run.json                    (release steps also carry `release`) profile, mode, args, selection, javaVersion, status, tiers (log file name, path, head, digest, modules, crashFiles)
    run.log  <tier>-<mode>.log   (e.g. custom-unit.log, core-fast.log; mode = build mode name slug, or custom / test / rerun; older runs: <tier>.log)
    summary.json                structured result for the MCP server
    crash/<tier>/               collected hs_err / dumpstream files
  releases/<label>-<yyyyMMdd-HHmmss>/
    release.json                type, label, steps (with run folders), decisions, git/version snapshot (branch, HEAD), artifact, tickets, note path
    evidence-<id>.pdf / .docx   evidence document(s); <label>.docx copy of the release note
    runs/<n>-<tier>-<mode>/     full copy of each step run folder (logs, run.json, summary.json, crash/), kept even if the run is pruned
  audit/<yyyy-MM>.jsonl         append-only audit log, one JSON entry per line (time, category, action, summary, workspace, target, result, detail); never auto-deleted or cleared
  trace.json                    Trace page memory: per workspace and tier, enabled flag and picked branch names
  notes/<id>/note.json          standalone release note drafts (plus the generated .docx)
  .persisted-scope              folders granted by the dialog (tauri-plugin-persisted-scope)
```

## Project layout

```
src/
  App.tsx, main.tsx               shell, page routing, notify view switch
  lib/settings.ts                 settings model, seeded SFC profile, defaults + overrides, migrations, store persistence
  lib/maven.ts, runner.ts         arg building from configured modes; env, java check, tier chain, spawn, cancel
  lib/decode.ts, logstore.ts      raw byte decoding; batched log buffer
  lib/runlog.ts, history.ts       run folder persistence; run listing and pruning
  lib/reports.ts, reactor.ts, crash.ts   surefire/failsafe parsing and the single test command; Reactor Summary; crash collection
  lib/pom.ts, versions.ts, versionCheck.ts   POM parsing and the version-chain check
  lib/git.ts, gitCommands.ts      read-only git status; the git gate (runGitAction + action registry)
  lib/trace.ts, traceStore.ts     Trace engine (seeds, refs, contained/equivalent/mentioned); UI in components/trace/
  lib/smartBuild.ts               smart build suggestion (diff since last successful build)
  lib/artifacts.ts                ~/.m2 cleanup scan and validated delete
  lib/useBuild.ts                 React hook wiring the runner to the UI
  lib/release.ts, pipeline.ts, preflight.ts, evidence*.ts, resultBlock.ts, useRelease.ts   the release flow
  lib/releaseNote.ts, noteGen.ts, noteDoc.ts, noteMapping.ts, noteDraft.ts, useNoteRows.ts   release notes (release flow and standalone page); noteMapping = template placeholder mapping
  lib/jira.ts, jiraTestState.ts, secrets.ts   JIRA service; credential store wrappers
  lib/integrations.ts             Apps page registry
  lib/mcp/                        MCP over HTTP: protocol, tools, runData, store, token, useMcpServer, attention
  lib/summary.ts                  summary.json / live.json writer (RunRecorder)
  lib/notify.ts, notifyWindow.ts  notifications (themed popup window)
  lib/openFolder.ts, appData.ts, workspaceDetect.ts, splash.ts, uiBus.ts
  assets/release-note.template.docx   built-in release note template (placeholders)
  components/                     Sidebar, TitleBar, TierCard, RunControls, SmartBuildPanel, ModuleSelect, LogViewer, TestDigest,
                                  BuildTrendChart, CommandPalette, VersionDialog, WorkspaceWizard, McpApprovalDialog, NotifyView, PathText, status, ui/*
  components/*Page.tsx            Tests, History, Release, Notes, Artifacts, Integrations (Apps), Settings pages
  components/release/             Create release view, run sections, release note panel, NoteParts
  components/integrations/        JiraDetail, McpDetail
  components/settings/            SettingsNav, registry, profiles, performance, release, git, integrations, data groups
docs/DONE.md                      implemented work
mcp/                              read-only stdio MCP server (own package, builds to mcp/dist)
src-tauri/                        plugin registration, mcp.rs, keyring commands, capabilities, icons (source.svg)
.claude/                          project agents (scout, executor) and permissions
```

## Roadmap (unfinished)

### Phase A
- **A3. Saved presets** (deferred by the user)
  - Settings gain `presets: {id, name, profileId, modeId, selection, customArgs}[]`, with a migration in `normalizeSettings`.
  - Run screen: presets as a row of outlined buttons above the controls; click fills the controls, Shift+click fills and runs; "Save as preset".
  - Settings → Presets tab: rename, reorder, delete.

### Phase D: insight and polish
- Artifact view: the WAR/EAR outputs per tier, with size and time (distinct from the ~/.m2 Artifacts cleanup page).
- Pre-commit check preset.

### Deferred items from finished work
- Notes page: writing to a UNC folder via Open folder.
- Workspaces: a country suffix in the detected environment line (skipped: deriving it from folder names needs brokerage-specific naming rules).
- Release: free-disk-space check (needs a shell permission); evidence zip and surefire XML copy (cut from the spec).

- Release note template mapping (implemented, awaiting try-out, see DONE.md): open ideas are custom delimiters, nested-section rows, a "Open preview in Word" action (needs a shell capability) and per-note-type rows from JIRA fields.

### Next up (agreed 2026-11-21; order: U2, then U4)

#### U2. WinSCP EAR upload
- Uses the console `WinSCP.com` from the user's WinSCP install. The login (host, user, key/password) stays in the WinSCP saved site;
  OMS Forge stores only the WinSCP folder and per-workspace **targets** `{name, savedSite, remoteDir, defaultOn}[]` (setting migration needed).
  Shell capability scoped to `WinSCP.com` only. Recommend an SSH key or a WinSCP master password (one-line hint).
- **Connection check (doubles as the VPN check):** `open <site> -timeout=5` then `exit`, for each ticked target. A timeout shows
  "Can't reach server. Are you connected to the VPN?" with Retry. Also catches a bad site name or host key.
- **Entry points:** Build page result (only after a successful run that built Custom with packaging); a Release **Upload** step;
  History (warn if the EAR in `target/` is newer than the run).
- **Flow:** dialog with the EAR (name, version, size, time) and target ticks → check → upload one target after another, with per-target progress.
  If the file already exists remotely, **ask first** (overwrite or skip) for each target. A failure doesn't stop the other targets; "Retry failed".
  Uses the `.filepart` transfer, so no half-uploaded EAR is left behind.
- **Release:** an upload failure **never fails the release**. Only build failures do. Upload results go into `release.json` and the evidence doc
  as an optional section ("not uploaded" / per-target result). Each result goes to the audit log and a notification.

#### U4. Auto-update
- `tauri-plugin-updater` (registration only) with an update signing key (private key in a GitHub secret; not Windows code signing).
- The release workflow also publishes `latest.json`. On startup the app offers "Update to x.y.z", then downloads, verifies and restarts.
- Until then: bump the version and run the new NSIS installer over the old one (same installer type every time). Data in %APPDATA% is kept.

### Trace (v1 done, see DONE.md)
- v3: recent queries list, Jira grouping in Compare (group the missing commits of A by Jira id), MCP `trace_change` tool (read-only).

### Out of scope
Git commit/push, deployment/Ansible, database access, code signing (for now).

## Open items / decisions

- [ ] **Release-page request item "5." was cut off** in the user's message. Ask the user what it was.
- [ ] **Open folder:** keep the `explorer /select` shell capability (`explorer-select`), or switch to the opener plugin `revealItemInDir`?
- [ ] **Sidebar label "ARTIFACT"** (singular, to fit the width): keep, or use an alternative?
- [ ] **Not yet tried in the app:** MCP HTTP bridge and registration with Claude Code, Smart build, Artifacts page, themed notification popup
  (and the other items marked "awaiting try-out" in docs/DONE.md: Phase P, C, R, release-branch checkout, Notes page).
- [ ] Smoke-test the installed (release) build.
- [ ] Rebuild the installers after the rebrand (`pnpm tauri build`).
- Done: the repo is under git (the user does all commits).
