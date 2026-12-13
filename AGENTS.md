# Triplapse — Agent Instructions & Project Principles

**Triplapse** is a local-first Next.js 15 + React 19 + TypeScript web app that turns travel photos and manual itineraries into animated 3D map-itinerary short videos (MapLibre GL v5 + Canvas2D + WebCodecs H.264 `.mp4`).

All agents working in this repository must follow these principles on every session.

---

## 1. Keep Project Documentation Continuously Updated

Documentation is a first-class part of this repository, not an afterthought. Whenever you add, change, benchmark, or remove behavior, update every relevant document before finishing your task:

- **`README.md`** — Product overview, user workflows, architecture diagram, decision log, tech stack, and test/performance numbers.
- **`IMPLEMENTATION_PLAN.md`** — Directory structure, TypeScript contracts, module specs, phase status, risk mitigations, and verification/benchmark summaries.
- **`ARCHITECTURE.md`** (and any other top-level/subfolder docs such as `mock-data/README.md`) — Keep aligned whenever present or affected.

Rules:
- Never leave stale references to removed features, deleted files, outdated APIs, or mismatched test counts.
- If a change introduces a new architectural decision or benchmark finding (including rejected prototypes), document the rationale so future sessions don't repeat the same work.

---

## 2. Git Workflow — Always Commit; Use Small Commits on a Branch for Larger Work

This is a Git-managed project. Treat version history as clean, reviewable engineering documentation:

1. **Always commit completed work:** Do not leave completed changes uncommitted in the working tree unless the user explicitly asks you not to commit (e.g., "design only" or "don't commit yet").
2. **Use a branch + small logical commits for larger changes:**
   - For multi-step features, refactors, or substantial changes, create a descriptive branch first (e.g., `feat/<topic>`, `refactor/<topic>`, `perf/<topic>`, `fix/<topic>`).
   - Split large changes into **small, focused, coherent commits** (for example: core types/logic → UI wiring → tests & documentation) rather than one giant commit.
   - For small, self-contained tasks (a single fix, doc edit, or minor tweak), a single clean commit on the active branch is fine.
3. **Commit hygiene:**
   - Use concise Conventional Commit messages (`feat(...)`, `fix(...)`, `refactor(...)`, `perf(...)`, `test(...)`, `docs(...)`, `chore(...)`).
   - Verify `git status` is clean before committing — never commit temporary build outputs (e.g., `.next-verify/`), scratch scripts, or accidental edits to `tsconfig.json`.
   - Do **not** push to remotes (`git push`) or rewrite published history unless the user explicitly asks.

---

## 3. Verification & Local Environment Notes

Before committing code changes, run verification checks:

- **Node / NVM:** In non-interactive shells where `node`/`npm` is not on `PATH`, load NVM first:
  ```bash
  export NVM_DIR="$HOME/.nvm"
  [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
  ```
- **Unit tests & TypeScript:**
  ```bash
  npm test && npm run typecheck
  ```
- **Isolated production build** (avoids colliding with a live `npm run dev` `.next/` directory):
  ```bash
  NEXT_DIST_DIR=.next-verify npm run build && rm -rf .next-verify && git checkout -- tsconfig.json
  ```
