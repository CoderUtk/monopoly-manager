# Property Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Optional per-room property, house and hotel tracking with rent tagging and property statistics.

**Architecture:** A `properties` map in the room next to `mortgages`. Ownership changes are new transaction types carrying a snapshot of the property before the change, so Undo restores it. Statistics are derived from the transaction log.

**Tech Stack:** Vite, React 18, TypeScript, Firebase Realtime Database, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-property-tracking-design.md`

## Global Constraints

- Off by default. A room with tracking off behaves exactly as today.
- A property on a rent payment is always optional.
- List: at most 60 properties; name 1–40 characters, unique ignoring case; price a whole number, 0 or more.
- `level`: 0 bare, 1–3 houses, 4 hotel.
- Only the Banker changes ownership, only while the game is active.
- The payment keypad must not move while an amount is typed (commit `83a3b1d`).
- New files stay under 500 lines; no new dependencies.
- Stage only the files of the task. `src/components/HistoryView.tsx` has earlier uncommitted whitespace/line-ending changes: before Task 8, check `git diff --ignore-all-space --ignore-cr-at-eol src/components/HistoryView.tsx` and tell the owner if it is not empty.
- Test: `npm test`. Build and typecheck: `npm run build`. Branch: `feat/property-tracking`.

## Review Focus

1. Stale screen on a second tap or phone: assigning a property that already has an owner is refused, with no money moved (Task 2).
2. A player who cannot afford the price or the house: refused, ownership unchanged (Task 2).
3. Property changes hands while the pay sheet is open: the tagged rent is refused (Task 3).
4. Rooms made before this change, with no `properties` key: load, pay, mortgage and end as today (Tasks 1, 4).
5. Mortgaging the same property twice: refused (Task 4).

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/propertyCatalog.ts` (new) | Default list, list validation, read-only queries. Imports types only. |
| `src/lib/propertyActions.ts` (new) | The four Banker actions. Imports helpers from `ledger.ts`; `ledger.ts` never imports it. |
| `src/lib/propertyStats.ts` (new) | Rent statistics. |
| `src/lib/properties.test.ts` (new) | All tests for the above and the ledger changes. |
| `src/components/PropertyListEditor.tsx` (new) | List editor on the create screen. |
| `src/components/PropertiesView.tsx` (new) | Properties screen. |
| `src/components/PropertyStatsCards.tsx` (new) | Statistics cards. |

---

### Task 1: Types, catalog, room creation and sync

**Files:**
- Create: `src/lib/propertyCatalog.ts`, `src/lib/properties.test.ts`
- Modify: `src/types/game.ts`, `src/lib/ledger.ts` (`createInitialRoom`), `src/lib/roomStore.ts` (`normalizeRoomState`)

**Interfaces (produces):**

```ts
// types/game.ts
interface Property { id: string; name: string; price: number; ownerId?: string; level: number; buildingSpend: number; pricePaid?: number }
interface PropertyInput { name: string; price: number }
// additions: RoomMeta.trackProperties?: boolean; RoomState.properties?: Record<string, Property>;
// Mortgage.propertyId?: string; Transaction.propertyId?: string; Transaction.propertyBefore?: Property;
// TransactionType |= 'property' | 'building'; CreateRoomInput.properties?: PropertyInput[]  (present = tracking on)

// propertyCatalog.ts
const DEFAULT_PROPERTIES: PropertyInput[]   // 26 rows from the spec table, in its order (Red, Green, Blue, Orange, Transport and utility)
const MAX_PROPERTIES = 60
function buildPropertyMap(list: PropertyInput[]): Record<string, Property>  // ids 'p01', 'p02', …; level 0, buildingSpend 0; throws Error
function sortedProperties(room: RoomState): Property[]                      // by id
function ownedProperties(room: RoomState, ownerId: string): Property[]
function isMortgaged(room: RoomState, propertyId: string): boolean          // an active mortgage has this propertyId
function levelLabel(level: number): string                                  // '', '1 house', '2 houses', '3 houses', 'Hotel'
function assetPrefill(room: RoomState, playerId: string): { properties: number; buildings: number }  // sum of price; sum of buildingSpend
```

- [ ] **Step 1: Write failing tests** in `properties.test.ts`. Add a `makeRoom(properties?, bankerStarts = true)` helper modelled on `makeRoomWithPlayers` in `ledger.test.ts` (players `p-creator`, `p-raj`, `p-priya`; creator is Banker; starting cash 15000).

```ts
it('has 26 default properties', () => {
  const map = buildPropertyMap(DEFAULT_PROPERTIES);
  expect(Object.keys(map)).toHaveLength(26);
  expect(map.p01).toEqual({ id: 'p01', name: 'Mumbai', price: 8500, level: 0, buildingSpend: 0 });
});
it.each([
  [[], /at least one/i],
  [[{ name: ' ', price: 1 }], /name/i],
  [[{ name: 'Goa', price: 1 }, { name: 'goa', price: 2 }], /twice|unique/i],
  [[{ name: 'Goa', price: NaN }], /price/i],
  [Array.from({ length: 61 }, (_, i) => ({ name: `n${i}`, price: 1 })), /60/],
])('rejects a bad list', (list, message) => {
  expect(() => buildPropertyMap(list)).toThrow(message);
});
it('turns tracking on only when a list is given', () => {
  expect(makeRoom().meta.trackProperties).toBe(false);
  expect(makeRoom().properties).toEqual({});
  expect(makeRoom(DEFAULT_PROPERTIES).meta.trackProperties).toBe(true);
});
it('keeps properties through a sync, and tolerates a room without them', () => {
  const room = makeRoom(DEFAULT_PROPERTIES);
  expect(applyRoomTransactionCallback(room, (r) => r).value?.properties).toEqual(room.properties);
  const { properties: _p, ...legacy } = makeRoom();
  expect(applyRoomTransactionCallback(legacy, (r) => r).value?.properties).toEqual({});
});
```

- [ ] **Step 2:** `npm test` fails (module missing).
- [ ] **Step 3:** Implement. `normalizeRoomState` must return `properties: normalizeRecordMap(candidate.properties)` and `meta.trackProperties: Boolean(...)`.
- [ ] **Step 4:** `npm test` and `npm run build` pass.
- [ ] **Step 5:** Commit `feat: add property catalog and room setup`.

### Task 2: Banker actions and Undo

**Files:**
- Create: `src/lib/propertyActions.ts`
- Modify: `src/lib/ledger.ts` (export `requireActiveGame`, `requireBanker`, `requireActivePlayer`, `nextTimestamp`, `createTransactionRecord`, `assertBankHasFunds`, `assertWithinNegativeLimit`; `UNDOABLE_TYPES`; `undoLastTransaction`), `src/lib/stats.ts` (`computeRoomStats`)
- Test: `src/lib/properties.test.ts`

**Interfaces:**
- Consumes: Task 1 types, `isMortgaged`, `levelLabel`.
- Produces (all return a new `RoomState`, all throw `LedgerError`):

```ts
assignProperty(room, { propertyId: string; playerId: string; amount: number; actorId: string })
moveProperty(room, { propertyId: string; playerId: string; actorId: string })
returnProperty(room, { propertyId: string; refund: number; actorId: string })
setPropertyLevel(room, { propertyId: string; level: number; amount: number; actorId: string })
```

Rules: `createTransactionRecord` gains `propertyId?` and `propertyBefore?`. Money and records:

| Action | fromId → toId | amount | Property after |
|---|---|---|---|
| assign (must be unowned) | player → BANK | amount (0 ok, debt limit) | ownerId, pricePaid = amount |
| move (owned, not mortgaged, new owner differs) | old → new | 0 | ownerId changes, rest kept |
| return (owned, not mortgaged) | BANK → owner | refund (Bank must have it) | no ownerId, no pricePaid, level 0, buildingSpend 0 |
| level up (owned, 0–4, differs) | owner → BANK | amount (debt limit) | buildingSpend + amount |
| level down | BANK → owner | amount (Bank must have it) | buildingSpend = round(spend × new / old) |

Type is `building` for level changes, `property` for the rest. Note is the property name, plus `: <levelLabel or 'No buildings'>` for level changes. Delete optional keys rather than setting them to `undefined` (the database rejects `undefined`).

Undo: one shared case for `property` and `building`: reverse `amount` between the non-BANK party and the Bank (skip when 0), then `properties[propertyId] = propertyBefore`. In `computeRoomStats`, count both types as `earned` when `toId` is the player, `spent` when `fromId` is.

- [ ] **Step 1: Write failing tests.**

```ts
const actor = 'p-creator';
const base = () => makeRoom(DEFAULT_PROPERTIES);
const owned = () => assignProperty(base(), { propertyId: 'p01', playerId: 'p-raj', amount: 8500, actorId: actor });

it('assign charges the player and the Bank receives it', () => {
  const room = owned();
  expect(room.players['p-raj'].balance).toBe(6500);
  expect(room.meta.bankBalance).toBe(108500);
  expect(room.properties?.p01).toMatchObject({ ownerId: 'p-raj', pricePaid: 8500 });
});
it('refuses an owned property, an unaffordable one, and a non-Banker', () => {
  expect(() => assignProperty(owned(), { propertyId: 'p01', playerId: 'p-priya', amount: 100, actorId: actor })).toThrow(/already/i);
  expect(() => assignProperty(base(), { propertyId: 'p01', playerId: 'p-raj', amount: 99999, actorId: actor })).toThrow(/balance|limit/i);
  expect(() => assignProperty(base(), { propertyId: 'p01', playerId: 'p-raj', amount: 1, actorId: 'p-raj' })).toThrow(/banker/i);
});
it('levels up, scales spend going down, and moves buildings with the property', () => {
  let room = setPropertyLevel(owned(), { propertyId: 'p01', level: 2, amount: 2000, actorId: actor });
  room = setPropertyLevel(room, { propertyId: 'p01', level: 1, amount: 500, actorId: actor });
  expect(room.properties?.p01).toMatchObject({ level: 1, buildingSpend: 1000 });
  expect(room.players['p-raj'].balance).toBe(5000);
  room = moveProperty(room, { propertyId: 'p01', playerId: 'p-priya', actorId: actor });
  expect(room.properties?.p01).toMatchObject({ ownerId: 'p-priya', level: 1, pricePaid: 8500 });
  expect(room.players['p-priya'].balance).toBe(15000);
});
it('return clears the property and pays the refund', () => {
  const room = returnProperty(owned(), { propertyId: 'p01', refund: 1000, actorId: actor });
  expect(room.properties?.p01).toEqual(base().properties?.p01);
  expect(room.players['p-raj'].balance).toBe(7500);
});
it('undo restores money and ownership', () => {
  const room = undoLastTransaction(owned(), { actorId: actor });
  expect(room.properties?.p01.ownerId).toBeUndefined();
  expect(room.players['p-raj'].balance).toBe(15000);
  expect(room.meta.bankBalance).toBe(100000);
});
it('refuses to move or return a mortgaged property', () => {
  const room = { ...owned(), mortgages: { m1: { id: 'm1', playerId: 'p-raj', propertyId: 'p01', propertyName: 'Mumbai', principal: 1, payoffAmount: 1, active: true, createdAt: 1, clearedAt: null } } };
  expect(() => moveProperty(room, { propertyId: 'p01', playerId: 'p-priya', actorId: actor })).toThrow(/mortgage/i);
  expect(() => returnProperty(room, { propertyId: 'p01', refund: 0, actorId: actor })).toThrow(/mortgage/i);
});
```

- [ ] **Step 2:** `npm test` fails.
- [ ] **Step 3:** Implement per the table.
- [ ] **Step 4:** `npm test`, `npm run build` pass.
- [ ] **Step 5:** Commit `feat: add property actions with undo`.

### Task 3: Rent tagged with a property

**Files:** Modify `src/lib/ledger.ts` (`applyPayment`). Test `src/lib/properties.test.ts`.

**Interfaces:** `applyPayment` input gains `propertyId?: string`, stored on the `transfer` transaction. It throws `"<recipient> does not own that property."` when the recipient does not own it or is the Bank.

- [ ] **Step 1: Write failing tests.**

```ts
const rent = (room: RoomState, toId: string) =>
  applyPayment(room, { fromId: 'p-priya', toId, amount: 500, actorId: 'p-priya', note: 'Rent', propertyId: 'p01' });

it('stores the property on rent', () => {
  expect(Object.values(rent(owned(), 'p-raj').transactions).pop()).toMatchObject({ propertyId: 'p01', note: 'Rent' });
});
it('refuses rent for a property the recipient no longer owns', () => {
  const moved = moveProperty(owned(), { propertyId: 'p01', playerId: actor, actorId: actor });
  expect(() => rent(moved, 'p-raj')).toThrow(/does not own/);
  expect(() => rent(owned(), 'BANK')).toThrow(/does not own/);
});
```

- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** `npm test`, `npm run build` pass.
- [ ] **Step 5:** Commit `feat: tag rent payments with a property`.

### Task 4: Mortgages and player exit

**Files:** Modify `src/lib/ledger.ts` (`issueMortgage`, `markPlayerExit`). Test `src/lib/properties.test.ts`.

**Interfaces:** `issueMortgage` input becomes `{ playerId; principal; actorId; propertyName?: string; propertyId?: string }`. With `meta.trackProperties`, `propertyId` is required, must be owned by the player and not mortgaged, and `propertyName` is taken from the property. Without it, unchanged. `markPlayerExit` resets the leaver's properties exactly as `returnProperty` does, with no money. Put that reset in `propertyCatalog.ts` as `unownedProperty(p: Property): Property` and use it in both places.

- [ ] **Step 1: Write failing tests.**

```ts
const mortgage = (room: RoomState, playerId = 'p-raj') =>
  issueMortgage(room, { playerId, propertyId: 'p01', principal: 1000, actorId: actor });

it('mortgages an owned property once', () => {
  const room = mortgage(owned());
  expect(Object.values(room.mortgages)[0]).toMatchObject({ propertyId: 'p01', propertyName: 'Mumbai' });
  expect(() => mortgage(room)).toThrow(/already mortgaged/i);
  expect(() => mortgage(owned(), 'p-priya')).toThrow(/does not own/i);
});
it('keeps free-text mortgages when tracking is off', () => {
  const room = issueMortgage(makeRoom(), { playerId: 'p-raj', propertyName: 'Goa', principal: 1000, actorId: actor });
  expect(Object.values(room.mortgages)[0].propertyName).toBe('Goa');
});
it('returns a leaver’s properties to the Bank', () => {
  const room = markPlayerExit(owned(), { targetPlayerId: 'p-raj', status: 'bankrupt', actorId: actor });
  expect(room.properties?.p01).toEqual(base().properties?.p01);
});
```

- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** `npm test`, `npm run build` pass.
- [ ] **Step 5:** Commit `feat: link mortgages and player exit to properties`.

### Task 5: Statistics

**Files:** Create `src/lib/propertyStats.ts`. Test `src/lib/properties.test.ts`.

**Interfaces:**

```ts
interface PropertyRentRow { propertyId: string; name: string; total: number; times: number; returnPct: number | null }
interface PlayerRentRow { propertyId: string; name: string; amount: number }
function computePropertyStats(room: RoomState, playerId: string):
  { table: PropertyRentRow[]; earned: PlayerRentRow[]; paid: PlayerRentRow[] }  // each sorted by money, highest first
```

Rent = `transfer`, not undone, with `propertyId`. `returnPct = Math.round(total / cost * 100)`, `cost = (pricePaid || price) + buildingSpend`, `null` when cost is 0.

- [ ] **Step 1: Write failing tests.**

```ts
it('totals rent per property and per player, ignoring undone rent', () => {
  const room = rent(rent(owned(), 'p-raj'), 'p-raj');
  expect(computePropertyStats(room, 'p-raj').table).toEqual([
    { propertyId: 'p01', name: 'Mumbai', total: 1000, times: 2, returnPct: 12 },
  ]);
  expect(computePropertyStats(room, 'p-raj').earned[0].amount).toBe(1000);
  expect(computePropertyStats(room, 'p-priya').paid[0].amount).toBe(1000);
  const undone = undoLastTransaction(room, { actorId: actor });
  expect(computePropertyStats(undone, 'p-raj').table[0]).toMatchObject({ total: 500, times: 1 });
});
it('is empty for a room without properties', () => {
  expect(computePropertyStats(makeRoom(), 'p-raj')).toEqual({ table: [], earned: [], paid: [] });
});
it('pre-fills end-game values', () => {
  const room = setPropertyLevel(owned(), { propertyId: 'p01', level: 4, amount: 3000, actorId: actor });
  expect(assetPrefill(room, 'p-raj')).toEqual({ properties: 8500, buildings: 3000 });
});
```

- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** `npm test`, `npm run build` pass.
- [ ] **Step 5:** Commit `feat: add property rent statistics`.

### Task 6: Create-room toggle and list editor

**Files:** Create `src/components/PropertyListEditor.tsx`. Modify `src/components/Lobby.tsx`, `src/components/Lobby.css`.

**Interfaces:** `PropertyListEditor({ rows, onChange, disabled }: { rows: { name: string; price: string }[]; onChange(rows): void; disabled: boolean })`. Price is a digits-only string while editing. On submit, Lobby maps a blank price to `NaN` so `buildPropertyMap` rejects it, and passes `properties` to `createRoom` only when the toggle is on.

- [ ] **Step 1:** Add the "Track properties" checkbox (same markup as `lobby-include-assets`), unticked. Ticking it also ticks "Count properties & houses/hotels at Game End", which stays untickable.
- [ ] **Step 2:** Editor: one row per property (name, price, remove button with `aria-label`), "Add property" (disabled at 60), "Reset to default". Targets at least 44px; inputs 16px or larger.
- [ ] **Step 3:** `npm run build` passes.
- [ ] **Step 4:** Commit `feat: add property setup on create room`.

### Task 7: Properties screen

**Files:** Create `src/components/PropertiesView.tsx`. Modify `src/App.tsx` (`ActiveTab` gains `'properties'`, tab and view shown only when `meta.trackProperties`), `src/components/TableView.tsx` (button like "Active mortgages", showing the player's property count), and the CSS file `MortgagesView` uses.

**Interfaces:** `PropertiesView({ room, playerId })`. Uses Task 2 actions through `runRoomMutation`, and `sortedProperties`, `ownedProperties`, `isMortgaged`, `levelLabel`.

- [ ] **Step 1:** Everyone sees properties grouped by owner, then the unowned ones, each with price, level and a "mortgaged" marker.
- [ ] **Step 2:** Banker, active game only. Assign form: native `<select>` of unowned properties, player, amount pre-filled with the list price (re-filled when the property changes). Per owned property: move (player select), return (refund, default 0), set level (select 0–4 plus amount, default 0). Ledger errors shown inline, as `MortgagesView` does. Disable controls while a mutation runs.
- [ ] **Step 3:** `npm run build` passes.
- [ ] **Step 4:** Commit `feat: add properties screen`.

### Task 8: Pay sheet, mortgage form and history

**Files:** Modify `src/components/PaySheet.tsx`, `MortgagesView.tsx`, `HistoryView.tsx`, `BankerBar.tsx` (`describe` switch).

- [ ] **Step 1: PaySheet.** When `mode === 'player_pay'`, the note equals "rent" ignoring case, tracking is on and the recipient owns something: show an optional native `<select>` in the footer above the note input, options `name · levelLabel · mortgaged`. Clear it when recipient or note changes, and on open. Pass `propertyId` to `applyPayment` only while the select is showing.
- [ ] **Step 2: MortgagesView.** With tracking on, replace the name input with a `<select>` of the target player's owned, unmortgaged properties and pass `propertyId`; show "No unmortgaged properties" and disable submit when empty.
- [ ] **Step 3: History.** Label `property` and `building` transactions in every switch over `tx.type` in `HistoryView.tsx` and `BankerBar.tsx` (title from the parties, detail from `note`; a move reads `Old → New · name`). Rent with a `propertyId` shows `Rent · <property name>`.
- [ ] **Step 4:** `npm run build` and `npm test` pass.
- [ ] **Step 5:** Commit `feat: show property on rent, mortgages and history`.

### Task 9: Statistics cards, end-game pre-fill, check in the browser

**Files:** Create `src/components/PropertyStatsCards.tsx`. Modify `src/components/StatsPanels.tsx` (render it when tracking), `src/components/BankerBar.tsx` (`handleToggleEndGame`).

- [ ] **Step 1:** Cards, using `stats-card` markup: "Property rent" (name, total, times paid, return %), "Rent earned" and "Rent paid" for the selected player. Show "No rent recorded yet" when empty.
- [ ] **Step 2:** When `meta.trackProperties`, initialise the end-game inputs from `assetPrefill`; otherwise as today.
- [ ] **Step 3:** `npm run build` and `npm test` pass.
- [ ] **Step 4:** `npm run dev` and play through with two tabs: create with tracking, assign, add a hotel, pay rent with the dropdown, mortgage, undo, end game, read statistics. Then create a room with tracking off and confirm nothing new appears. Needs a Firebase config in `.env`; if absent, ask the owner. Use a throwaway room.
- [ ] **Step 5:** Commit `feat: add property statistics and end-game prefill`.
