import type { Property, PropertyInput, RoomState, Transaction } from '../types/game';

export const MAX_PROPERTIES = 60;
export const MAX_PROPERTY_NAME_LENGTH = 40;

const row = (name: string, price: number): PropertyInput => ({ name, price });

/** Default list: Indian "Business" board, grouped Red, Green, Blue, Orange, transport and utility. */
export const DEFAULT_PROPERTIES: PropertyInput[] = [
  row('Mumbai', 8500), row('Ahmedabad', 8500), row('Kolkata', 6500), row('Hyderabad', 3500), row('Darjeeling', 2500),
  row('New Delhi', 6000), row('Goa', 4000), row('Cochin', 3000), row('Mysore', 2500), row('Chandigarh', 2500),
  row('Kanpur', 4000), row('Jaipur', 3000), row('Agra', 2500), row('Patna', 2000), row('Indore', 1500),
  row('Chennai', 7000), row('Srinagar', 5000), row('Bengaluru', 4000), row('Amritsar', 3300), row('Shimla', 2200),
  row('Air India', 10500), row('Railway', 9500), row('Motor Boat', 5500), row('BEST', 3500), row('Water Works', 3200),
  row('Electric Company', 2500),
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
export function unownedProperty({ id, name, price }: Property): Property {
  return { id, name, price, level: 0, buildingSpend: 0 };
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
  return `${fromName} → ${toName}`;
}

/** Note shown in history, with the property name on tagged rent. */
export function noteWithProperty(room: Pick<RoomState, 'properties'>, tx: Transaction): string | null {
  const name = tx.type === 'transfer' ? room.properties?.[tx.propertyId ?? '']?.name : undefined;
  return [tx.note?.trim(), name].filter(Boolean).join(' · ') || null;
}
