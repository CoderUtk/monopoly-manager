import type { Property, RoomState } from '../types/game';
import { formatCurrency } from '../lib/format';
import { canBuild, HOTEL_LEVEL, levelLabel, ownedProperties, sortedProperties } from '../lib/propertyCatalog';

export type Purchase = { kind: 'buy' | 'build'; propertyId: string; level: number };

const KINDS = [
  ['buy', 'Buy property'],
  ['build', 'Build'],
] as const;

function choices(room: RoomState, playerId: string, kind: Purchase['kind']): Property[] {
  return kind === 'buy'
    ? sortedProperties(room).filter((property) => !property.ownerId)
    : ownedProperties(room, playerId).filter((property) => canBuild(room, property));
}

/** The chosen property, or nothing once it is no longer on offer. */
export function purchaseTarget(room: RoomState, playerId: string, purchase: Purchase | null) {
  if (!purchase) return undefined;
  return choices(room, playerId, purchase.kind).find((p) => p.id === purchase.propertyId);
}

/** Pay Bank shortcuts that also record what was bought. */
export function BankPurchase({
  room,
  playerId,
  purchase,
  level,
  disabled,
  onChange,
}: {
  room: RoomState;
  playerId: string;
  purchase: Purchase | null;
  level: number;
  disabled: boolean;
  onChange: (purchase: Purchase | null) => void;
}) {
  const kinds = KINDS.filter(([kind]) => choices(room, playerId, kind).length > 0);
  if (kinds.length === 0) return null;
  const options = purchase ? choices(room, playerId, purchase.kind) : [];
  const target = purchaseTarget(room, playerId, purchase);
  const { currencySymbol, currencyLocale } = room.meta;

  return (
    <div className="stack-xs">
      <div className="pay-comment-chips" role="group" aria-label="Buy from the Bank">
        {kinds.map(([kind, label]) => {
          const isActive = purchase?.kind === kind;
          return (
            <button
              key={kind}
              type="button"
              className={isActive ? 'pay-comment-chip pay-comment-chip--active' : 'pay-comment-chip'}
              aria-pressed={isActive}
              disabled={disabled}
              onClick={() => onChange(isActive ? null : { kind, propertyId: '', level: 0 })}
            >
              {label}
            </button>
          );
        })}
      </div>
      {purchase && (
        <select
          className="select"
          aria-label={purchase.kind === 'buy' ? 'Property to buy' : 'Property to build on'}
          value={target?.id ?? ''}
          onChange={(event) => onChange({ ...purchase, propertyId: event.target.value, level: 0 })}
          disabled={disabled}
        >
          <option value="">Choose property</option>
          {options.map((property) => (
            <option key={property.id} value={property.id}>
              {purchase.kind === 'buy'
                ? `${property.name} · ${formatCurrency(property.price, currencySymbol, currencyLocale)}`
                : [property.name, levelLabel(property.level)].filter(Boolean).join(' · ')}
            </option>
          ))}
        </select>
      )}
      {purchase?.kind === 'build' && target && (
        <select
          className="select"
          aria-label="Buildings"
          value={level}
          onChange={(event) => onChange({ ...purchase, level: Number(event.target.value) })}
          disabled={disabled}
        >
          {Array.from({ length: HOTEL_LEVEL - target.level }, (_, i) => target.level + 1 + i).map((i) => (
            <option key={i} value={i}>
              {levelLabel(i)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
