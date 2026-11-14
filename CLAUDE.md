# CLAUDE.md — OMS Forge (folder: oms-builder)

OMS Forge is a desktop tool, built with Tauri 2 + React + TypeScript, that builds the OMS Core → Country → Custom Maven chain.
Read `PLAN.md` first. It covers scope, stack, environment, what is done (v1), and the v2 roadmap.

## Rules

- **Never run git commands that write history** (commit, push, amend, rebase). The user commits.
  At the end of a task, print a suggested commit message.
- **Never run Maven against the OMS repos** (for example `D:\PROJECTS\OMS\WORKSPACES\SFC`) without
  asking first. Those builds are slow, and the user runs them. Reading OMS POMs, report folders and logs is fine.
- Keep the tool brokerage-neutral. No tier folder names or paths go in code; they belong in profiles and settings.
  The only exception is the seeded SFC profile in `src/lib/settings.ts`.
- Do not write to the OMS repos.
- Keep build logic in TypeScript (`src/lib/`). Rust stays minimal (plugin registration). The user does not know Rust.
- Scope shell commands in Tauri capabilities to what is needed: `mvn.cmd`, `java`, read-only `git`, and `taskkill`.
  fs write stays limited to `$APPDATA`.
- Use pnpm, not npm or yarn.
- Keep changes minimal and focused; no unrelated reformatting.

## Conventions

- **Settings changes need a migration.** When you change the settings shape, extend `normalizeSettings` in
  `src/lib/settings.ts` so older stored `settings.json` files still load.
- **Process output is raw bytes.** Spawn with `encoding: "raw"` and decode via `src/lib/decode.ts`
  (`toBytes` → `decodeBytes`/`LineDecoder`). Never let the plugin decode UTF-8 itself, because Maven emits cp1252.
  Only the exit code decides a tier's status.
- **Tier naming.**
  - Tier roles show as CORE / COUNTRY / CUSTOM (`tierRole`).
  - The user label, or the folder basename, is the secondary text (`tierLabel`).
  - Never show "Step N".
- **Build modes come from settings** (`buildModes`, `buildBase`, `offline`). Don't hard-code mode args.
- **UI style.** It follows the shadcn preset (`radix-sera`):
  - near-black flat panels, square corners
  - uppercase tracked titles (`.panel-title`) and labels (`.field-label`)
  - monochrome, with status colours as the only colour
  - reuse `components/status.tsx`, `PathText`, and `components/ui/*`
- The user usually has `pnpm tauri dev` running. Don't start or kill it. Verify with `pnpm build`, and also run
  `cargo check` when Rust, capabilities or icons change.
- App icons are generated from `src-tauri/icons/source.svg` (`pnpm tauri icon src-tauri/icons/source.svg`).
  Delete the `android/` and `ios/` output.

## Workflow

The user prefers delegating: a Haiku agent for read-only scouting, and a Sonnet agent for writing code.
The main session coordinates the agents, checks their reports, and relays the results.

## Commands

```bash
pnpm install
pnpm tauri dev      # run app (first run compiles Rust, takes several minutes)
pnpm build          # frontend typecheck + build (quick verification)
pnpm tauri build    # NSIS + MSI installers in src-tauri/target/release/bundle/
```

## Access to OMS code

Start sessions with the workspace added read-only:
`claude --add-dir D:\PROJECTS\OMS\WORKSPACES\SFC`
