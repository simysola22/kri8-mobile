# Review: `artifacts/mockup-sandbox`

**Status: reviewed, not changed.** Per the owner's instruction, the folder has not been modified or deleted. Retention is the owner's decision.

## What it is

A standalone Vite and React app, left over from the Replit development environment. It is a sandbox for previewing UI mockups. It has its own `index.html`, `vite.config.ts`, `tsconfig.json` and `components.json` (shadcn/ui).

Its only code beyond the UI kit is:
- `mockupPreviewPlugin.ts`, a Vite plugin that scans `src/components/mockups/` and generates `src/.generated/mockup-components.ts`. That folder does not exist now, and the generated module map is empty.
- `src/App.tsx` and `src/main.tsx`, the preview shell.

## Contents

| Item | Count or state |
| --- | --- |
| Files outside the UI kit | 15 |
| shadcn/ui components in `src/components/ui/` | 55 |
| Those 55 that match the web app's copy exactly | 50 |
| Those that differ from the web app's copy | 5: `badge`, `button`, `chart`, `input-group`, `sidebar` |
| Mockup pages or components (`src/components/mockups/`) | none |
| Generated module map entries | 0 |

The five differing components were not compared line by line in this review. Compare them before any decision to remove the folder.

## Dependencies and effect on the main application

This is the most important finding.

1. **It is a pnpm workspace member.** `pnpm-workspace.yaml` lists `artifacts/*`, so `pnpm install` installs it. Its devDependencies are recorded in the shared `pnpm-lock.yaml`.
2. **CI typechecks it.** The root `typecheck` script runs `pnpm -r --filter "./artifacts/**"`, and the CI `quality` job runs the root typecheck (`reliability.yml`, line 53). A type error in this folder fails the main build.
3. **It shares catalog versions.** It uses 17 `catalog:` entries, and the web app uses 19. The shared versions of `vite`, `react`, `tailwindcss`, `framer-motion` and `zod` are set once in `pnpm-workspace.yaml`. Changing a catalog version changes both apps.
4. **It uses Replit-only plugins.** `@replit/vite-plugin-cartographer` and `@replit/vite-plugin-runtime-error-modal` come from the catalog. The web app also lists them (`artifacts/kri8/package.json`). Their presence in the web app is part of the same Replit legacy.
5. **Nothing imports it.** No other package, app, workflow or script references `mockup-sandbox`, apart from its own `package.json` and the lockfile.

**Effect on the main app if left in place:** no runtime effect. It adds install and typecheck time, and it can fail CI if it breaks. It can also block a catalog upgrade, because both apps must move together.

**Effect if removed:** the lockfile must be regenerated, and CI's typecheck no longer covers this folder. Nothing in production depends on it.

## Reusable material

- **The UI kit.** The 50 identical shadcn/ui components are already in the web app, so nothing is lost by removing the sandbox. The five differing components are worth comparing before any removal, in case the sandbox version is newer.
- **The preview plugin.** Reusable only if the team wants a design-preview workflow. It depends on a Replit-style development setup.
- **No design mockups are in the folder.** Any design references from the past would be in the Replit project history or in `attached_assets/`, which this review did not open.

## Options for the owner

1. **Keep as is.** No risk. It stays in CI and in the lockfile.
2. **Move the five differing components into the web app, then delete the sandbox.** Smallest long-term cost. Needs a short review of those five files first.
3. **Delete the sandbox entirely.** Removes CI time and Replit dependencies. Regenerate the lockfile and confirm CI passes.
4. **Exclude it from CI** by removing it from the root typecheck, without deleting it. A middle option.

**Recommendation:** option 2. Compare the five differing components with the web app's copies, keep whichever is newer or better, then remove the sandbox in a separate commit. Until then, option 1.
