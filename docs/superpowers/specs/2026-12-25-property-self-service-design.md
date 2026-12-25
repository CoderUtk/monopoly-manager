# Property self-service and paid sales — short design

Status: awaiting approval.

## Why

The Banker is a bottleneck for every purchase and house. Players should do their own spending,
and trades between players should move money in one step.

## What changes

1. **Sell between players (Banker only).** The Move form gets a price box, blank by default
   (blank or 0 means a free move, as today). The buyer pays the seller in the same step.
   The buyer's debt limit applies. Mortgaged properties still cannot move.
2. **Players buy for themselves.** A "Buy a property" panel on the Properties tab lists
   unowned properties, nothing preselected. Price is the list price and cannot be edited.
   The button reads like "Buy Mumbai for ₹8,500".
3. **Players build for themselves.** On their own property cards: choose more houses or a
   hotel and type the cost. Level up only.
4. **Return to Bank pre-fill (Banker, editable).** List price plus half of what was spent on
   buildings. Mumbai (₹8,500) with ₹3,000 of houses pre-fills ₹10,000.

5. **Card view.** Owned and unowned properties show as cards, 2 across at every width.
   Opening Manage or Build widens that card to the full row. Houses show as small house
   icons, a hotel as a hotel icon.
6. **Defaults.** Pass Start 1,500 and negative balance limit 2,000 for new rooms.
7. **Start game** is for the room creator only.
8. **Pay Bank shortcuts.** With Bank as recipient, "Buy property" and "Build" record what was
   bought along with the payment. No tax shortcuts: taxes depend on properties and houses held.

The Banker keeps every current control, including the editable price for auctions.
Selling houses and returning a property stay Banker only.

## Rules I chose (correct any)

- White properties get no building controls, for players and Banker.
- Players cannot build on a mortgaged property.
- A player's building cost must be above 0.
- Selling houses back pre-fills half of the spend being removed, matching rule 4.
- Half of an odd amount rounds down.
- No turn order or build-evenly checks. The app does not know whose turn it is.

## Undo

Banker's "Undo last" covers self-buys, self-builds and paid sales, returning the money to
whoever paid it. It steps back newest move first.

## Approaches considered

- **Extend the existing property actions (chosen).** Each action decides whether the person
  acting may do it; history, stats and Undo keep working.
- **Separate player actions.** Duplicates the ownership and money rules.
- **Offer and accept between players.** Needs pending-offer state; rejected in favour of
  Banker-only sales.

## Constraints and limits

- Permissions are enforced in the app, not by the database rules (unchanged).
- Every phone must reload after the release.
- Existing rooms get the new behaviour; no data migration.

## Not doing

Saved house or hotel prices, player-to-player offers, player sell-back or return.
