# Property Tracking: Design

Items marked **(my call)** were not discussed with the owner of the project. Check those first.

## Intent

Optionally track who owns which property, with houses and hotels, so the table can see which properties earn rent and can end the game without counting cards by hand. Cash-only play must stay exactly as fast as it is today.

## Goals

- Opt-in per room, set on the create-room screen. Off by default.
- A default property list (below) that the creator can edit while creating the room.
- The Banker assigns properties and sets houses or hotel.
- Rent payments can be tagged with a property, chosen from a dropdown.
- Property statistics: top rent earners, times rent paid, return on price, per-player breakdown.
- Property and building values pre-filled at game end.

## Non-goals

- No rent tables or automatic rent amounts. The payer reads the title card and types the amount.
- No colour-group rules (double rent, build evenly, sell buildings before trading).
- No editing of the list (names, prices, adding, removing) after the room is created **(my call)**.
- No player-initiated buying or trading inside the app. Only the Banker changes ownership.
- No colour-group statistics.

## Anti-goals

- Any extra required tap on a payment when tracking is off, or a required property on a rent payment when it is on.
- Money and ownership drifting apart after Undo.
- The payment keypad shifting while an amount is being typed (fixed in commit `83a3b1d`).

This reverses the "no hardcoded city/property catalog" non-goal of `2026-11-13-monopoly-manager-design.md`: the catalog is now present, but optional and editable.

## Constraints

- Static Vite + React app with Firebase Realtime Database. No server code.
- All changes to a room are pure functions in the ledger layer, run through `runRoomMutation`.
- Project rule: files under 500 lines. `ledger.ts` is already well over, so property logic goes in a new module.
- `normalizeRoomState` in `roomStore.ts` rebuilds the room from a fixed set of keys. It **must** carry `properties` through, or the next mutation deletes it.
- A phone still running the old bundle would delete `properties` the same way. Everyone must reload after this ships. The service worker is network-first, so a reload is enough.
- Realtime Database drops `null` and empty values, so optional fields must be optional in the types.

## Approaches considered

1. **A `properties` map in the room, plus property fields on transactions (chosen).** Same pattern as mortgages. Current ownership is read directly; Undo and statistics come from the transaction log.
2. **Ownership derived by replaying the transaction log.** Undo comes free, but trades, corrections and every read get more complicated.
3. **Property as a name tag on rent only, no owner.** Smallest, but gives no buildings, no filtered dropdown and no return on price.

## Data model

- `meta.trackProperties?: boolean`
- `properties/{propertyId}`: `id`, `name` (1–40 characters, unique ignoring case), `price` (whole number, 0 or more), `ownerId?` (absent means the Bank holds it), `level` (0 = bare, 1–3 houses, 4 = hotel), `buildingSpend` (whole number), `pricePaid?`.
- IDs are assigned in list order at creation so the list displays in that order.
- Transactions gain an optional `propertyId`, two types (`property`, `building`), and enough of the previous property state to reverse them.
- List limit: 60 properties **(my call)**.

## Behaviour

### Creating the room

A "Track properties" checkbox. When ticked, show the list with editable name and price, remove, add, and "Reset to default". Ticking it also ticks "Count properties & houses/hotels at Game End", which can still be unticked **(my call)**. The list is validated when the room is created.

### Properties screen

New screen, reached the same way as Mortgages, shown only when tracking is on. Everyone can view it; only the Banker sees controls. Actions work only while the game is active.

- **Assign** (Bank to player): amount defaults to the list price, editable, 0 allowed. The player pays the Bank, subject to the debt limit. `pricePaid` is set to the amount.
- **Move** (player to player): no money moves; the players settle through Pay. Houses, hotel and `pricePaid` travel with the property **(my call)**.
- **Return to Bank**: the Banker types the refund (default 0), paid by the Bank if it has the funds. Buildings and `pricePaid` are cleared.
- **Change buildings**: set the level and type the amount (charged when the level goes up, refunded when it goes down; 0 allowed). Going up adds the amount to `buildingSpend`. Going down scales `buildingSpend` by new level / old level, rounded **(my call)**.
- A mortgaged property cannot be moved or returned until the mortgage is cleared **(my call)**.
- All four are recorded in history and reversible with "Undo last".
- Bankruptcy or removal returns that player's properties to the Bank with buildings cleared **(my call)**. As today, this cannot be undone.

### Paying rent

On a player-to-player payment, when the note is "Rent", tracking is on and the recipient owns at least one property, show an optional native dropdown of the recipient's properties with their building level and a "mortgaged" marker. The amount is still typed. Changing recipient or note clears the choice. The ledger rejects a `propertyId` the recipient does not own. History shows the property name next to the note.

### Mortgages

With tracking on, the Banker picks from the player's unmortgaged properties instead of typing a name. The mortgage amount is still typed. With tracking off, nothing changes.

### Game end

With tracking and asset counting both on, the end-game fields are pre-filled: properties = sum of list prices of owned properties (mortgaged ones included, since the payoff is already subtracted), houses/hotels = sum of `buildingSpend`. The Banker can edit both. Pre-fill comes from current tracking even after a reopen, so earlier manual edits are not kept **(my call)**.

### Statistics

In the existing statistics panels (History and Game Over). Rent means a non-undone player-to-player payment carrying a `propertyId`; untagged rent is not counted.

- Table: each property with rent, sorted by total collected, with times paid and return.
- Return = all rent collected ÷ (`pricePaid`, or list price if that is 0 or absent, + `buildingSpend`), as a percentage. Omit when the divisor is 0 **(my call on the details)**.
- Selected player: rent earned by property and rent paid by property.

## Default properties

Read from a photo of the owner's Indian "Business" board. All confirmed by the owner, though Patna, Kolkata and Srinagar were hard to read in the photo.

| Group | Properties (₹) |
|---|---|
| Red | Mumbai 8500, Ahmedabad 8500, Kolkata 6500, Hyderabad 3500, Darjeeling 2500 |
| Green | New Delhi 6000, Goa 4000, Cochin 3000, Mysore 2500, Chandigarh 2500 |
| Blue | Kanpur 4000, Jaipur 3000, Agra 2500, Patna 2000, Indore 1500 |
| Orange | Chennai 7000, Srinagar 5000, Bengaluru 4000, Amritsar 3300, Shimla 2200 |
| Transport and utility | Air India 10500, Railway 9500, Motor Boat 5500, BEST 3500, Water Works 3200, Electric Company 2500 |

Groups are listed for reference and order only; they are not stored **(my call)**. Transport and utility entries behave like any other property, including buildings **(my call)**.

## Testing

Unit tests in the existing Vitest setup for: each property action and its Undo, rejection of rent tagged with a property the recipient does not own, `properties` surviving `normalizeRoomState`, game-end pre-fill, and the statistics. A room with tracking off must behave as before.

## Left to the builder

Component layout, styling and wording, function and file names, and how previous property state is stored on a transaction.
