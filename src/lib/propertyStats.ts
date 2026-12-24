import type { RoomState, Transaction } from '../types/game';
import { sortedProperties } from './propertyCatalog';

export interface PropertyRentRow {
  propertyId: string;
  name: string;
  total: number;
  times: number;
  returnPct: number | null;
}

export interface PlayerRentRow {
  propertyId: string;
  name: string;
  amount: number;
}

/** Rent by property: table-wide, plus what one player earned and paid. Highest money first. */
export function computePropertyStats(
  room: RoomState,
  playerId: string
): { table: PropertyRentRow[]; earned: PlayerRentRow[]; paid: PlayerRentRow[] } {
  const rents = Object.values(room.transactions ?? {}).filter(
    (tx) => tx.type === 'transfer' && !tx.undone && tx.propertyId
  );
  const properties = sortedProperties(room);
  const sum = (list: Transaction[]) => list.reduce((total, tx) => total + tx.amount, 0);

  const table = properties
    .map((property) => {
      const mine = rents.filter((tx) => tx.propertyId === property.id);
      const total = sum(mine);
      const cost = (property.pricePaid || property.price) + property.buildingSpend;
      return {
        propertyId: property.id,
        name: property.name,
        total,
        times: mine.length,
        returnPct: cost > 0 ? Math.round((total / cost) * 100) : null,
      };
    })
    .filter((row) => row.times > 0)
    .sort((a, b) => b.total - a.total);

  const forPlayer = (side: 'toId' | 'fromId'): PlayerRentRow[] =>
    properties
      .map((property) => ({
        propertyId: property.id,
        name: property.name,
        amount: sum(rents.filter((tx) => tx.propertyId === property.id && tx[side] === playerId)),
      }))
      .filter((row) => row.amount > 0)
      .sort((a, b) => b.amount - a.amount);

  return { table, earned: forPlayer('toId'), paid: forPlayer('fromId') };
}
