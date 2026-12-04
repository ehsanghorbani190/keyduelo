# 0005 — Monkeytype-style word sets for multi (+ solo)

**Goal.** Multiplayer matches can use **different word sets** like
monkeytype. A `wordSet` per room, chosen by host, applied server-side at
`startRace`, shared in `RaceConfig`. Ship **`english`, `english_1k`,
`english_5k`, `shakespeare`**. Solo gets it for free.

**Depends on:** `0000`, `0001`. Independent slice after `0001`.
**Owns:** `packages/shared/src/wordsets/**`, `packages/shared/src/textgen.ts`,
`RaceConfig.wordSet`, `apps/server` `startRace` + `sanitizeConfig`,
`apps/web/components/ConfigBar.tsx`, `apps/web/app/page.tsx`,
`apps/web/lib/settings/*` (solo parity; additive `wordSet`), 
`apps/server/sql` `matches.word_set`. (`0004` reads `wordSet`.)

## Current

`generateText(wordCount, { punctuation })`; `COMMON_WORDS` only;
`RaceConfig { mode, wordCount, timeSeconds, punctuation }`; server
`startRace` → `generateText(wordCount, { punctuation })`; `sanitizeConfig`
drops unknown; `ConfigBar` no word-set; solo uses `COMMON_WORDS`.

## Requirements

1. **`wordSet`** in `RaceConfig` (`0000`), default `'english'`, server
   `sanitizeConfig` validates against `WORD_SETS` (unknown→`'english'`),
   persisted room config, broadcast, `RoomMeta`. `wordSet` change only in
   lobby (host; `update_config`); applied next `startRace`; same `text`
   for **all** players (server already sends identical `text`).
2. **`generateText`** `wordSet?: WordSet` (keep `source` override; `source`
   wins); `pickWords` no-double-pick across chosen list; `punctuation`
   orthogonal. **Fairness:** server picks once, broadcasts `text`. 
3. **Vendored lists** `packages/shared/src/wordsets/`. GPL-3.0-compatible;
   lowercase; no punctuation; `SOURCES.md`. 
   - `english` = existing `COMMON_WORDS`.
   - `english_1k`, `english_5k` — **vendor from monkeytype** (`english_1k`,
     `english_5k`; GPL-3.0). 
   - `shakespeare` — **vendor from monkeytype `english_shakespearean.json`**
     (or public-domain Shakespeare); attribute. (User's "shakespearen".)
4. **Host UI.** `ConfigBar` (multi + solo controlled) word-set selector;
   lobby `ConfigDisplay`/`RoomRow` show `wordSet`; `HostControls`. 
   `update_config`. Disabled when not lobby / non-host. 
5. **Solo parity.** `Settings.wordSet` (validated; default `english`);
   `apps/web/app/page.tsx` passes it; not required by user but trivial.
6. **`word_count`/`time`** interplay unchanged. Time-mode buffer
   (`TIME_MODE_BUFFER_WORDS=250`) must still exceed longest possible
   output for the chosen list; verify `english_1k/5k` short words don't
   reduce need; keep 250 or bump. No comments added. 
7. **`matches.word_set`** (`0004`) recorded; per-`wordSet` bests optional.

## Word list format

`packages/shared/src/wordsets/<set>.json` `string[]` **or** `.ts`
`readonly string[]`; exported `WORDLISTS: Record<WordSet, readonly string[]>`.
`WORD_SETS` order. **No inline comments.** Keep `COMMON_WORDS` re-export
(`english`). Add license attribution file. 

## Acceptance criteria

- `wordSet` round-trips host → server → all clients; `sanitizeConfig`
  rejects unknown; default `english`.
- `startRace` uses chosen list; `text` identical for all; punctuation +
  no-double-pick preserved; `TIME_MODE_BUFFER_WORDS` safe.
- 4 sets ship; `shakespeare` + `english_1k` + `english_5k` non-empty;
  sourced + attributed; typecheck/build green.
- `ConfigBar` host can pick; non-host sees it; lobby `RoomMeta` shows it.
- `node:test`: `generateText` per `wordSet`, `source` override, unknown
  `wordSet`→`english`, deterministic `rng`. No comments added.

## Notes
- Don't ship huge lists in the main bundle path unnecessarily; it's a
  shared server-selected list; bundle size acceptable for web too. 
- Keep `@monkey-type/shared/wordlist` export working (back-compat).
