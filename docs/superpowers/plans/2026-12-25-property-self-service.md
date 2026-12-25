# Property self-service and paid sales — plan

Spec: `docs/superpowers/specs/2026-12-25-property-self-service-design.md` (approved; cards are 2 across at every width).

1. `src/lib/propertyActions.ts`, `propertyCatalog.ts`, `ledger.ts` (Undo), test first in `src/lib/propertySelfService.test.ts`:
   - `assignProperty`: a player may buy for themselves at list price; anything else needs the Banker.
   - `setPropertyLevel`: an owner may level up (cost above 0, not mortgaged); no new buildings on white.
   - `moveProperty(…, amount?)`: Banker only; buyer pays seller; Undo reverses it.
   - `returnRefund(property)` and `saleRefund(property, level)` for the pre-filled amounts.
2. `PropertiesView.tsx`, `LedgerViews.css`: 2-across cards, Buy panel, Build control, sale price, refund pre-fill.
3. Browser play-through with two players at phone width.
