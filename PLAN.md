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

### Phase A: daily-driver basics

1. **Desktop notification on finish.** Pass or fail with the duration. The plugin is already registered.
2. **Run history.** A list of `runs/*/run.json` with status, mode, profile and duration. Open a past run's logs and
   digest, and offer "Rerun same". This depends on run.json, which already exists.
3. **Saved presets.** A preset is a named combo of profile, mode, selection and custom args, offered as one-click
   buttons on the run screen.

### Phase B: Git awareness (read-only git, already in capabilities)

4. **Git status per tier,** shown on the tier cards:
   - branch, dirty state, ahead/behind the base branch
   - the base branch is a profile setting (SFC default `development_sfc`)
   - a warning when the JIRA IDs in branch names differ across tiers
5. **Parent-version check across tiers.** Read the POMs, check that each tier's parent version matches the installed
   lower tier, and warn about stale `~/.m2` artifacts (compare timestamps).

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
