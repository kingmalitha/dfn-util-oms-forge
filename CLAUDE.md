# CLAUDE.md — oms-builder

Tauri 2 + React + TypeScript desktop tool that builds the OMS Core → Country → Custom Maven chain.
Read `PLAN.md` first: it has scope, stack, environment and build order.

## Rules

- **Never run git commands that write history** (commit, push, amend, rebase). The user commits.
  At the end of a task, print a suggested commit message.
- **Never run Maven against the OMS repos** (for example `D:\PROJECTS\OMS\WORKSPACES\SFC`) without
  asking first. Those builds are slow, and the user runs them. Reading the OMS POMs and report folders is fine.
- Keep the tool brokerage-neutral: no hard-coded tier folder names or paths in code. They belong in profiles/settings.
  An SFC profile may be seeded as a default.
- Do not write to the OMS repos.
- Keep build logic in TypeScript (`src/lib/`); Rust stays minimal (plugin registration). The user does not know Rust.
- Scope shell commands in Tauri capabilities to what is needed (`mvn.cmd`, `java`, `git` read-only, `taskkill`).
- Use pnpm, not npm or yarn.
- Keep changes minimal and focused; no unrelated reformatting.

## Commands

```bash
pnpm install
pnpm tauri dev      # run app (first run compiles Rust, takes several minutes)
pnpm tauri build    # installer
```

## Access to OMS code

Start sessions with the workspace added read-only:
`claude --add-dir D:\PROJECTS\OMS\WORKSPACES\SFC`
