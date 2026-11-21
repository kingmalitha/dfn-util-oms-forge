# CLAUDE.md — OMS Forge (folder: oms-builder)

OMS Forge is a desktop tool, built with Tauri 2 + React + TypeScript, that builds the OMS Core → Country → Custom Maven chain.
Read `PLAN.md` first; implemented work is in `docs/DONE.md`. PLAN.md covers scope, stack, environment, layout, the remaining roadmap and open items.

## Rules

- **Never run git commands that write history** (commit, push, amend, rebase). The user commits.
  At the end of a task, print a suggested commit message.
- **Never run Maven against the OMS repos** (for example `D:\PROJECTS\OMS\WORKSPACES\SFC`) without
  asking first. Those builds are slow, and the user runs them. Reading OMS POMs, report folders and logs is fine.
- Keep the tool brokerage-neutral. No tier folder names or paths go in code; they belong in profiles and settings.
  The only exception is the seeded SFC profile in `src/lib/settings.ts`.
- Do not write to the OMS repos.
- Git is read only except two writes, both user-confirmed, gated in Settings > Git and blocked by default:
  `checkout <existing local branch>` (also blocked when tracked changes exist), and `fetch --prune origin` (Trace page; it only updates remote-tracking refs, never branches or files, no credential handling).
  Never commit, push, pull, merge or create branches. "behind" is the last fetched state.
- Keep build logic in TypeScript (`src/lib/`). Rust stays minimal (plugin registration). The user does not know Rust.
- Rust exception: four small secret-store commands (`set_secret`, `has_secret`, `get_secret`, `delete_secret`) in
  `src-tauri/src/lib.rs`, using the `keyring` crate. No maintained Tauri 2 keyring plugin exists, and a secret must not live in JS or settings.
- Rust exception 2: a thin MCP HTTP bridge in `src-tauri/src/mcp.rs` (`mcp_start`, `mcp_stop`, `mcp_reply`; crate `tiny_http`).
  It only listens on 127.0.0.1, checks Host, Origin and the bearer token (credential store, `mcp-token`), and forwards the JSON-RPC body
  to the webview as the `mcp-request` event. All MCP logic (protocol, tools, approval) stays in TypeScript (`src/lib/mcp/`).
  Exception to the secrets rule: the MCP page reads `mcp-token` once to build the copyable registration command (masked on screen).
- All git goes through the gate `runGitAction` in `src/lib/gitCommands.ts`; never spawn git elsewhere. Add every new git command
  to its registry (it then shows in Settings > Git, where it can be blocked). Write actions are blocked by default;
  `checkout` and `fetch` have tightly scoped capability entries (`git-checkout`: `checkout <branch>` only; `git-fetch`: exactly `fetch --prune origin`).
- Scope shell commands in Tauri capabilities to what is needed: `mvn.cmd`, `java`, read-only `git`, and `taskkill`.
  fs write stays limited to `$APPDATA`. One exception: fs remove also allows `$HOME/.m2/repository/com/dfn/oms/**` for the Artifacts page (disk cleanup).
  Capability globs cannot name the configured cleanup root, so `src/lib/artifacts.ts` validates every delete (a version folder `<artifact>/<version>` strictly inside the cleanup root) and deletes only under ~/.m2/repository/com/dfn/oms, user-confirmed.
- Use pnpm, not npm or yarn.
- `mcp/` is the read-only MCP server (own pnpm package `oms-forge-mcp`, build with `pnpm --filter oms-forge-mcp build`). It only reads files the app writes
  in the app data folder (`summary.json`, `live.json`, `run.json`, `releases/`, `settings.json`); it never writes, never starts builds and never returns secrets.
  The app writes `summary.json` from `src/lib/summary.ts` (via `RunRecorder`); keep both sides in step when the format changes.
- Keep changes minimal and focused; no unrelated reformatting.

## Conventions

- **Settings changes need a migration.** When you change the settings shape, extend `normalizeSettings` in
  `src/lib/settings.ts` so older stored `settings.json` files still load.
- **Profiles are shared defaults plus per-workspace overrides.** `Settings.defaults` holds every profile-level field except identity;
  a stored workspace (`ProfileRecord`) holds only name, the three tier paths/labels and `overrides`. Consumers never read
  `settings.profiles` fields directly: they use `resolveProfile` / `getActiveProfile` / `profileByName` (the merged, legacy-shaped `Profile`).
  New profile-level fields go into `ProfileDefaults` (with a migration in `normalizeSettings`) and into the Settings UI through `<Overridable path="...">`.
- **Secrets go in the OS credential store** (Windows Credential Manager, via `src/lib/secrets.ts`), never in
  `settings.json`, run folders or logs. The UI can only set, delete or test for a secret, never read it back. A secret is read
  only inside the function that makes the request, and is never logged or put in an error message.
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
  - shell: one merged top bar (logo cell, workspace controls, window controls), icon sidebar with an active tile, hairline borders
  - reuse `components/status.tsx`, `PathText`, and `components/ui/*`
  - Tooltips: only the themed `Hint` (shadcn Tooltip); never native `title=`.
  - UI copy (descriptions, hints, empty states): one short, plain sentence, written for the user, not the implementer.
    Say what the user gets ("See what each branch has that the other doesn't"), not how it works (no "refs", "per tier repo", git terms).
    Add at most one caveat, and only if it changes how the user reads the result (e.g. "Origin branches are as of the last fetch").
    Put details in a `Hint`, or leave them out. Update the text when the feature changes.
- The user usually has `pnpm tauri dev` running. Don't start or kill it. Verify with `pnpm build`, and also run
  `cargo check` when Rust, capabilities or icons change.
- App icons are generated from `src-tauri/icons/source.svg` (`pnpm tauri icon src-tauri/icons/source.svg`).
  Delete the `android/` and `ios/` output.

## Workflow

The user prefers delegating: a Haiku agent for read-only scouting, and a Sonnet agent for writing code.
The project agents are `.claude/agents/scout.md` (Haiku, read-only) and `.claude/agents/executor.md` (Sonnet, writes code).
The main session coordinates the agents, checks their reports, and relays the results.
When work is finished, record it in `docs/DONE.md` and keep only unfinished items in `PLAN.md`.

### After a new feature (before calling it done)

1. **UI audit:** `/impeccable audit` on the changed UI files.
2. **Stress test:** `/break-ui` (worst-case data) on the changed screens, plus other design skills where they fit (e.g. `review-animations` for new motion).
3. **Code review:** `/code-review` on the uncommitted changes.
4. **Report and fix:** list the findings (P0–P3 and bugs) to the user, propose the fixes, and apply them once the user agrees. Then re-run `pnpm build`.

### New release

When the user asks to prepare a release, do these in order and report each result:

1. **Audit changed UI.** Run `/code-review` and `/impeccable audit` on the pages changed since the last `v*` tag. Fix P0/P1 findings (with the user's go-ahead) before continuing; list the rest.
2. **Build checks.** `pnpm build` and `cargo check` (in `src-tauri`) must pass. Ask the user to smoke-test the `pnpm tauri build` installers (NSIS and MSI); don't run it unasked.
3. **Version bump.** `pnpm release:bump <x.y.z>` sets package.json, tauri.conf.json and Cargo.toml. Propose the version (semver from the changes) and let the user confirm it.
4. **Release notes.** Draft them from the `docs/DONE.md` entries added since the last tag (`git log <last-tag>..HEAD -- docs/DONE.md`), grouped as Features / Fixes, in plain user language (see the UI copy rule).
5. **Hand over.** Print the suggested commit message and the tag commands (`git tag v<x.y.z>` and `git push origin v<x.y.z>`). The user commits, tags and pushes; the GitHub workflow builds the draft release.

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
