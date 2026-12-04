# 0006 — OPTIONAL Phase B: server-side keystroke replay anti-cheat

**Status:** optional follow-up. **Not required** for `0002`. Only after
`0002` (canonical metrics) + `0001`. Flagged so it's not blocking.
**Goal.** Remove the last trust boundary: in `0002` Phase A the server
still trusts client-sent `correctChars` / `keystrokes` / `errors`. Here
the server **derives everything itself** by replaying keystrokes through
the **same pure engine** the client uses, making canonical WPM/accuracy
and `0004` stats **fully server-authoritative**.

**Depends on:** `0000`, `0001`, `0002`. **Feeds:** `0004` (cleaner data).
**Owns:** move `apps/web/lib/typing/engine.ts` →
`packages/shared/src/engine.ts`, server per-player replay, protocol `key`
events, client sends no metrics. (Keeps pure API `init`/`typeChar`/
`backspace`/`finish`/`metrics`.)

## Current (Phase A after `0002`)

Client computes counters; sends `progress` `{ charIndex, keystrokes,
correctChars, errors }` + `finish`; server recomputes `wpm`/`accuracy`
but **trusts the counts.** `engine.ts` is pure but in web.

## Changes

1. **Move `engine.ts`** to `packages/shared/src/engine.ts`, re-export;
   web imports from shared (`@monkey-type/shared/engine`); no behavior
   change; **unit tests ported.** Keep no comments rule; don't reformat.
2. **Protocol `key` events** (replace/extend `progress`):
   ```ts
   | { type: 'key'; key: string; ts?: number }      // single printable char
   | { type: 'backspace'; ts?: number }
   ```
   plus `start`/`finish`. Server applies `typeChar`/`backspace` to a
   per-player `EngineState` seeded with server `text`. **Server-anchored
   time**; `ts` advisory only. `progress`-style aggregate snapshots can
   remain derived output, not input. Client no longer sends
   `correctChars`/`keystrokes`/`errors`/wpm. 
3. **Server replay** per player: `EngineState`; recompute `metrics`
   server-side each event + on scoreboard tick + at `endRace`;
   `correctChars`/`keystrokes`/`errors` from server state. Same canonical
   anchoring (`0002`). **Identical** results; nothing client-forgeable.
4. **Words-mode finish:** server detects `position===text.length`
   itself; `finish` advisory. Time mode unaffected (server timer `0002`).
5. **Fairness + robustness:** validate `key` (single char; ignore invalid;
   rate-sane), `backspace`, unicode; latency doesn't change scoring
   (server ordering); reconnect/resume re-applies log; **no trust of
   `ts`.** Keep `0002` outputs identical for honest clients (golden test).
6. `0004` now records **server-derived** `keystrokes`/`errors`/
   `correct_chars`. 

## Non-goals
- Not changing canonical metric (`0002`), ranking, scoring (`0004`),
  wordSets (`0005`). Not building a full replay UI. 

## Acceptance criteria
- Engine moved to shared; web+server both use it; tests pass; `0002`
  outputs **identical** for honest inputs (golden test).
- Client sends only `key`/`backspace`/`start`/`finish`; no metric fields.
- Server-computed `wpm`/`accuracy`/`keystrokes`/`errors`/`correctChars`
  == honest client's local engine; forged client numbers have no effect.
- `0004` uses server-derived counters. typecheck/lint/test green; no
  comments added. 

## Risks
- Protocol breaking change; version bump; client must send ordered keys;
  dropped/duplicated keys reconciled by server order. Higher message
  volume; consider per-keystroke vs batched (batched arrays still fully
  replayable; pick batched if volume concern — still server-derived).
