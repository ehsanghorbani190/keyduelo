# 0003 — Ask for name on join; persistent id + name; name is a setting

**Goal.** Joining a room **asks for your name**. The name is **saved** and
**reused on next matches**; treat it as a **setting**. Each person has a
**stable `userId`** independent of name, used for `0004`. Stop joining as
a generic guest.

**Depends on:** `0000`, `0001`. **Feeds:** `0004`. Can run in parallel
with `0002` / `0005` after `0001`.
**Owns:** `apps/web/lib/storage/*`, `apps/web/lib/settings/*`,
`apps/web/app/play/[code]/page.tsx` (join screen),
`apps/web/app/play/page.tsx`, shared `join`/`PlayerPublic` (additive),
server `handleJoin` (name + userId; sanitize).

## Current behavior (to change)

- `/play/[code]` **auto-joins**; nickname from `localStorage mtmp:nickname`
  or **random `guest####`**; server `sanitizeNickname` falls back `'guest'`;
  **no persistent id** (`player.id = crypto.randomUUID()` per join);
  `nickname` name; per-room `hostToken`.
- `/play` landing has **optional** nickname, **not** shown on `/play/[code]`
  direct links.
- Name persisted in a separate `nickname.ts`, **not** in `SettingsProvider`.

## Requirements

1. **Ask for name.** `/play/[code]` renders a **join screen** before
   opening the socket. Field **prefilled with saved name**. Explicit
   **join** action. Works for direct shared links, not just `/play`.
   Spectator path (`?spectate=1`): name optional / not required for
   scoring but can still prefill; not blocking. **No auto-guest on this
   path.** (Server `guest####` fallback remains for protocol robustness.)
2. **Saved.** On join, persist `name`. **Reused on next matches**
   (`next_race`, rejoin, new room, reload) — prefilled; user can edit
   anytime. 
3. **"Saved on session."** Interpretation chosen: **localStorage**
   (persists across sessions + reloads; required for `0004` all-time id +
   reuse). `name` key + `userId` key; SSR-safe; `try/catch`; trim;
   maxLength `NAME_MAX_LENGTH` (20); empty → block join on client /
   `guest####` server fallback. (User selected localStorage.)
4. **Look at it like a setting.** Add **`name`** to `Settings` +
   `SettingsProvider` + persisted storage; editable; validated per-field;
   unknown/malformed → default; back-compat migrate `mtmp:nickname` →
   `name`. Single source; `/play` + `/play/[code]` + join screen + any
   settings UI all read/write the same `name`. (Keep rest of `Settings`.)
5. **Persistent `userId`.** `lib/storage/userId.ts`: read or
   `crypto.randomUUID()` once; persist; never change on rename; SSR-safe;
   `try/catch`. Send `userId` in `join`. Server uses it for `PlayerPublic.
   userId`, `RaceResult.userId`, `0004`. (Separate from per-room
   `playerId`; reconnect/refresh reclaims; hostToken unaffected.)
6. **Renaming.** `nickname` → `name`. Server emits `name`; `RoomMeta.
   hostNickname`→`hostName`. **Accept** inbound `join.nickname` alias +
   legacy `mtmp:nickname`. Server `sanitizeName`. Keep `sanitizeNickname`
   alias server-side if cheap.
7. **Host-token** flow unchanged; `userId` doesn't replace `hostToken`.
8. Server `join` accepts `userId` + `name`; `PlayerPublic.userId`;
   spectators excluded from scoring; `userId` not trusted for anything
   security-relevant (no auth; it's identity for stats, not a capability).

## Join UX (concrete)

```
/play/[code] (+ ?spectate=1)
  → resolve name from Settings (persisted) 
  → if invalid room code: error
  → render JoinScreen: name input (prefilled, maxLength), "join" button
     (spectator: "watch" / optional name)
  → on submit: update Settings.name (persist), connect Socket.IO,
     emit `message` { type:'join', userId, name, hostToken?, asSpectator? }
  → NOT connected until submitted
```

`enabled` in `useRoomConnection` gated on a **confirmed name** + valid
code. `next_race` doesn't re-prompt; name persists. 

## "next matches" / session

- After `race_end` + `next_race`, same `userId` + `name`; no re-ask.
- Rejoin/refresh: `userId` persisted; `name` persisted; prefill; saved
  `hostToken` per code still reclaims host.
- "Look at it like a setting": also reuse this `name` on solo/next
  matches + `/play`.

## Server changes

`handleJoin`: read `userId` (uuid; sanitize; generate server fallback if
absent — still ephemeral then, no `0004` credit), `name = sanitizeName(
msg.name ?? msg.nickname)`, `|| guest####`, maxLength 20. Store `userId`
on `PlayerInternal`. **Don't** treat `userId` as auth. Emit in snapshot
+ `RaceResult`. `RoomMeta.hostName`. `sanitizeConfig` gains `wordSet`
(`0005`, additive; ignore here).

## Shared changes (additive, `0000`)

- `PlayerPublic.userId`, `PlayerPublic.name`, `RaceResult.userId`,
  `RaceResult.name`, `RoomMeta.hostName`; `ClientMessage.join.userId` +
  `name` + back-compat `nickname?`; `Settings.name` (web);
  `NAME_MAX_LENGTH`; `sanitizeName`. `PROTOCOL_VERSION` bump handled in
  `0000`.

## Acceptance criteria

- Visit `/play/XXXXX` fresh → **name prompt shown**, no connection until
  submit. Submit name → joined with that name everywhere (roster,
  scoreboard, results, host list, lobby `/play` row).
- Reload / `next_race` / new match → name **prefilled + reused**; can
  edit; persisted. Not `guest####` for a real user.
- Stable `userId` across reloads/renames; `PlayerPublic.userId` present;
  `RaceResult.userId` present; scoreboard `0004` keys on it.
- `name` is in `SettingsProvider` + persisted + validated; `nickname`
  legacy migrated; back-compat alias accepted inbound.
- No CF changes; typecheck/lint/test green; no comments added.

## Tests

`node:test` + RTL-style where feasible: sanitize; empty→fallback;
legacy migrate; `userId` generate-once + persist; join gating; name
reuse; `userId` stable across rename; spectator exclusion. 
