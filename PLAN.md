# oms-builder — Plan

Desktop tool to build the DirectFN NewGen OMS three-tier Maven chain (Core → Country → Custom)
with a modern UI. Brokerage-neutral: tier folders come from a workspace profile.

## Background

- The OMS workspace contains three separate Git repos, one per tier, linked by Maven parents
  (resolved from the Maven repo, not sibling folders). A tier must be `mvn install`-ed before the tier above it.
  - SFC example (`D:\PROJECTS\OMS\WORKSPACES\SFC`):
    - Core: `gbl_x_ntpoms`
    - Country: `sa_x_ntpoms`
    - Custom: `sa_sfc_ntpoms`
- Current manual flow (Git Bash): run `java8`, then in each tier:
  - Unit: `mvn clean install -o`
  - IT: `mvn clean install -PIntegrationTestL1 -o`
  - Fast: `mvn clean install -DskipTests -o`
- Country has a forked-VM crash during tests (cause unknown); the workaround is `-DforkCount=0`.

## Environment (confirmed 2026-11-13)

| Item | Value |
|---|---|
| JDK 8 | `C:\Users\malithab\scoop\apps\openjdk8-redhat\current` (1.8.0_342). The `java8` bash function sets `JAVA_HOME` and prepends `bin` to `PATH` |
| Maven | `C:\Program Files\apache-maven-3.8.4` (`mvn.cmd`) |
| Node / pnpm | Node 24.14.0, pnpm 12.4.1 (global) |
| Rust | User installed it; not yet visible on PATH in the old session. Check `rustc -V`, `cargo -V` in a new terminal |
| MSVC Build Tools | Installing (VS 2022 Build Tools, VCTools workload) |

## Tech stack

- **Tauri 2** desktop shell, with minimal Rust (plugin registration only, ~20 lines)
- **React + TypeScript + Vite**, **Tailwind CSS**, **shadcn/ui**, dark mode
- Plugins:
  - `@tauri-apps/plugin-shell`: run `mvn.cmd`, `git`, `taskkill`, and stream output. Scope the allowed commands in capabilities
  - `@tauri-apps/plugin-fs`: reports, crash files, history
  - `@tauri-apps/plugin-notification`
  - `@tauri-apps/plugin-dialog`: folder pickers
  - `@tauri-apps/plugin-store`: settings
- Package manager: **pnpm**
- All build logic lives in TypeScript (`src/lib/`)

## v1 scope

1. **Tier chain with stop-on-failure.** A failed tier marks the rest **Skipped**. Optional "continue on failure" toggle, off by default.
2. **Build modes:**
   - Fast: `-DskipTests -o`
   - Unit: `-o`
   - IT: `-PIntegrationTestL1 -o`
   - Custom: free-form arguments
   - Every mode runs `clean install`
3. **Tier selection:** all, from a given tier, or a single tier.
4. **JDK control:** set `JAVA_HOME` and `PATH` per run, and verify `java -version` before starting.
5. **Per-tier extra flags,** saved (e.g. Country `-DforkCount=0`).
6. **Live log viewer:**
   - streaming output
   - ERROR/WARN highlighting
   - search
   - jump to first error
   - auto-scroll toggle
   - log file per tier per run
7. **Stop/cancel:** kill the Maven process tree (`taskkill /PID <pid> /T /F`).
8. **Run summary:** per tier, show status (Idle/Running/Passed/Failed/Skipped/Cancelled), duration and the `BUILD FAILURE` reason.
9. **Workspace profiles:** name, root path, and Core/Country/Custom folder names (any brokerage).
11. **Failed-test digest:** parse `target/surefire-reports` and `target/failsafe-reports` XML, and offer a "copy rerun command" action (`mvn -pl X test -Dtest=Y#m`).
12. **Crash collector:**
    - Detect `The forked VM terminated` or `There was an error in the forked process`.
    - Gather `hs_err_pid*.log`, `*.dumpstream` and `*.dump` into the run folder.
    - Show them in a crash panel.

## Later (v1.x and beyond)

10. Git status per tier: branch, dirty state, ahead/behind `development_sfc`; warn on mismatched JIRA IDs across tiers
13. Module-level runs (`-pl X -am`), with modules read from the POMs
14. Single test runner
15. Run history, with "rerun same"
16. Desktop notification on finish
17. Saved presets
18. Smart build from `git diff`
19. Parent-version check across tiers, and a warning about stale `~/.m2` artifacts
20. Offline fallback (retry without `-o` on a missing artifact)
21. Build-time trends chart
22. Run queue/scheduler
23. Artifact view (WAR/EAR files)
24. Log/report zip export
25. Pre-commit check preset
26. Command palette (Ctrl+K)
27. Light/dark theme toggle

**Out of scope:** git commit/push, deployment/Ansible, database access.

## Run data layout

```
%APPDATA%/oms-builder/          (or app data dir from Tauri)
  settings.json                 profiles, JDK path, Maven path, per-tier flags
  runs/<yyyyMMdd-HHmmss>/
    run.json                    mode, tiers, args, status, durations
    core.log  country.log  custom.log
    crash/                      collected hs_err / dumpstream files
```

## Project layout

```
oms-builder/
  src/
    lib/runner.ts       tier chain, env (JAVA_HOME/PATH), spawn, stop-on-fail, cancel
    lib/maven.ts        arg building per mode/tier
    lib/reports.ts      surefire/failsafe XML parsing
    lib/crash.ts        crash detection and collection
    lib/settings.ts     profiles and persistence
    components/         TierCard, RunPanel, LogViewer, TestDigest, CrashPanel, Settings
  src-tauri/            Rust entry, plugin registration, capabilities/*.json
```

## Build order

1. Scaffold:
   - `pnpm create tauri-app` (React + TS)
   - Tailwind and shadcn/ui
   - plugins and capabilities
2. Settings and profiles, including a seeded SFC profile.
3. Runner: spawn, stream, stop-on-fail, cancel. Test with Fast mode on Core.
4. UI: dashboard (tier cards), run panel, log viewer.
5. Test digest and crash collector.
6. Package with `pnpm tauri build`, producing an MSI/NSIS installer.

## Open items

- [ ] Rust visible in a new terminal (`rustc -V`, `cargo -V`, default toolchain `stable-x86_64-pc-windows-msvc`)
- [ ] MSVC Build Tools installation finished
- [ ] `git init` this folder (the user does all commits)
