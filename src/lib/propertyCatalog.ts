import type { Property, PropertyColor, PropertyInput, RoomState, Transaction } from '../types/game';

export const MAX_PROPERTIES = 60;
export const MAX_PROPERTY_NAME_LENGTH = 40;

const group = (color: PropertyColor, rows: [string, number, number?][]): PropertyInput[] =>
  rows.map(([name, price, pair]) => ({ name, price, color, ...(pair ? { pair } : {}) }));

/** Default list: Indian "Business" board, by board colour. White is transport and utilities. */
export const DEFAULT_PROPERTIES: PropertyInput[] = [
  ...group('red', [['Mumbai', 8500], ['Ahmedabad', 4000], ['Kolkata', 6500], ['Hyderabad', 3500], ['Darjeeling', 2500]]),
  ...group('green', [['New Delhi', 6000], ['Goa', 4000], ['Cochin', 3000], ['Mysore', 2500], ['Chandigarh', 2500]]),
  ...group('blue', [['Kanpur', 4000], ['Jaipur', 3000], ['Agra', 2500], ['Patna', 2000], ['Indore', 1500]]),
  ...group('orange', [['Chennai', 7000], ['Srinagar', 5000], ['Bengaluru', 4000], ['Amritsar', 3300], ['Shimla', 2200]]),
  ...group('white', [['Air India', 10500, 3], ['Railway', 9500, 2], ['Motor Boat', 5500, 1], ['BEST', 3500, 2], ['Water Works', 3200, 3], ['Electric Company', 2500, 1]]),
];

/** Validate a creator-edited list and key it by id (p01, p02, …) so it keeps its order. */
export function buildPropertyMap(list: PropertyInput[]): Record<string, Property> {
  if (list.length === 0) {
    throw new Error('Add at least one property, or turn property tracking off.');
  }
  if (list.length > MAX_PROPERTIES) {
    throw new Error(`The property list is limited to ${MAX_PROPERTIES}.`);
  }
  const seen = new Set<string>();
  const map: Record<string, Property> = {};
  list.forEach((input, index) => {
    const name = input.name.trim();
    if (name.length < 1 || name.length > MAX_PROPERTY_NAME_LENGTH) {
      throw new Error(`Property name must be between 1 and ${MAX_PROPERTY_NAME_LENGTH} characters.`);
    }
    if (seen.has(name.toLowerCase())) {
      throw new Error(`"${name}" is in the property list twice.`);
    }
    seen.add(name.toLowerCase());
    if (!Number.isInteger(input.price) || input.price < 0) {
      throw new Error(`Enter a price (a whole number, 0 or more) for ${name}.`);
    }
    const id = `p${String(index + 1).padStart(2, '0')}`;
    map[id] = { id, name, price: input.price, level: 0, buildingSpend: 0 };
    if (input.color) {
      map[id].color = input.color;
    }
    if (input.color === 'white' && input.pair) {
      map[id].pair = input.pair;
    }
  });
  return map;
}

export const HOTEL_LEVEL = 4;

export function levelLabel(level: number): string {
  if (level === HOTEL_LEVEL) return 'Hotel';
  if (level === 1) return '1 house';
  return level > 1 ? `${level} houses` : '';
}

export function isMortgaged(room: RoomState, propertyId: string): boolean {
  return Object.values(room.mortgages ?? {}).some((m) => m.active && m.propertyId === propertyId);
}

/** The property as the Bank holds it: no owner, no buildings. */
export function unownedProperty({ ownerId, pricePaid, ...deed }: Property): Property {
  return { ...deed, level: 0, buildingSpend: 0 };
}

/** Whether the owner may add houses or a hotel: colour property, below hotel, no mortgage. */
export function canBuild(room: RoomState, property: Property): boolean {
  return (
    Boolean(property.ownerId) &&
    property.color !== 'white' &&
    property.level < HOTEL_LEVEL &&
    !isMortgaged(room, property.id)
  );
}

export function sortedProperties(room: RoomState): Property[] {
  return Object.values(room.properties ?? {}).sort((a, b) => a.id.localeCompare(b.id));
}

export function ownedProperties(room: RoomState, ownerId: string): Property[] {
  return sortedProperties(room).filter((property) => property.ownerId === ownerId);
}

/** End-game starting values: deed prices and what was spent on buildings. */
export function assetPrefill(
  room: RoomState,
  playerId: string
): { properties: number; buildings: number } {
  const owned = ownedProperties(room, playerId);
  return {
    properties: owned.reduce((sum, property) => sum + property.price, 0),
    buildings: owned.reduce((sum, property) => sum + property.buildingSpend, 0),
  };
}

/** History wording for a property or building change. */
export function propertyChangeTitle(tx: Transaction, fromName: string, toName: string): string {
  if (tx.type === 'building') {
    return tx.toId === 'BANK' ? `${fromName} built` : `${toName} sold buildings`;
  }
  if (tx.toId === 'BANK') return `${fromName} bought from Bank`;
  if (tx.fromId === 'BANK') return `${toName} returned to Bank`;
  return tx.amount > 0 ? `${fromName} bought from ${toName}` : `${fromName} → ${toName}`;
}

/** Pre-filled Return to Bank amount: list price plus half of what went into buildings. */
export function returnRefund(property: Property): number {
  return property.price + Math.floor(property.buildingSpend / 2);
}

/** Pre-filled refund for selling down to `level`: half of the spend being removed. */
export function saleRefund(property: Property, level: number): number {
  const kept = property.level > 0 ? Math.round((property.buildingSpend * level) / property.level) : 0;
  return Math.floor((property.buildingSpend - kept) / 2);
}

/** Note shown in history, with the property name on tagged rent. */
export function noteWithProperty(room: Pick<RoomState, 'properties'>, tx: Transaction): string | null {
  const name = tx.type === 'transfer' ? room.properties?.[tx.propertyId ?? '']?.name : undefined;
  return [tx.note?.trim(), name].filter(Boolean).join(' · ') || null;
}

/**
 * Three of one colour doubles rent on the bare ones. A mortgaged property neither
 * gets it nor counts towards the three. White pairs are not colour sets.
 */
export function hasDoubleRent(room: RoomState, propertyId: string): boolean {
  const property = room.properties?.[propertyId];
  if (!property?.ownerId || !property.color || property.color === 'white' || property.level > 0) {
    return false;
  }
  if (isMortgaged(room, propertyId)) return false;
  const inSet = ownedProperties(room, property.ownerId).filter(
    (p) => p.color === property.color && !isMortgaged(room, p.id)
  );
  return inSet.length >= 3;
}

/** The other white properties in this one's combo. */
export function comboPartners(room: RoomState, propertyId: string): Property[] {
  const property = room.properties?.[propertyId];
  if (!property?.pair) return [];
  return sortedProperties(room).filter((p) => p.pair === property.pair && p.id !== propertyId);
}

/**
 * True when the owner also holds a partner and neither is mortgaged.
 * The card's special rule applies; nothing doubles.
 */
export function holdsCombo(room: RoomState, propertyId: string): boolean {
  const ownerId = room.properties?.[propertyId]?.ownerId;
  if (!ownerId || isMortgaged(room, propertyId)) return false;
  return comboPartners(room, propertyId).some(
    (p) => p.ownerId === ownerId && !isMortgaged(room, p.id)
  );
}
