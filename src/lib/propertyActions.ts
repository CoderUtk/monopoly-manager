import type { Property, RoomState, TransactionType } from '../types/game';
import {
  assertBankHasFunds,
  assertWithinNegativeLimit,
  createTransactionRecord,
  LedgerError,
  nextTimestamp,
  requireActiveGame,
  requireActivePlayer,
  requireBanker,
} from './ledger';
import { HOTEL_LEVEL, isMortgaged, levelLabel, unownedProperty } from './propertyCatalog';

/** Who may act is decided by each action: players act for themselves, the Banker for anyone. */
function requireProperty(room: RoomState, propertyId: string): Property {
  requireActiveGame(room);
  const property = room.properties?.[propertyId];
  if (!property) {
    throw new LedgerError('PROPERTY_NOT_FOUND', 'That property could not be found.');
  }
  return property;
}

function requireOwner(property: Property): string {
  if (!property.ownerId) {
    throw new LedgerError('PROPERTY_NOT_OWNED', `${property.name} has no owner.`);
  }
  return property.ownerId;
}

function requireClear(room: RoomState, property: Property): void {
  if (isMortgaged(room, property.id)) {
    throw new LedgerError('PROPERTY_MORTGAGED', `Clear the mortgage on ${property.name} first.`);
  }
}

function assertAmount(amount: number): void {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new LedgerError('INVALID_AMOUNT', 'Amount must be a whole number of 0 or more.');
  }
}

/** Move money from `fromId` to `toId` (player or Bank), record the change, store the new property. */
function commitChange(
  room: RoomState,
  change: {
    type: TransactionType;
    fromId: string;
    toId: string;
    amount: number;
    actorId: string;
    before: Property;
    after: Property;
    note: string;
  }
): RoomState {
  const { type, fromId, toId, amount, actorId, before, after, note } = change;
  let players = room.players;
  let bankBalance = room.meta.bankBalance;

  if (amount > 0) {
    if (fromId === 'BANK') {
      assertBankHasFunds(room, amount);
      bankBalance -= amount;
    } else {
      const payer = requireActivePlayer(players, fromId, 'Player');
      assertWithinNegativeLimit(payer, payer.balance - amount, room.meta.negativeLimit);
      players = { ...players, [payer.id]: { ...payer, balance: payer.balance - amount } };
    }
    if (toId === 'BANK') {
      bankBalance += amount;
    } else {
      const payee = requireActivePlayer(players, toId, 'Player');
      players = { ...players, [payee.id]: { ...payee, balance: payee.balance + amount } };
    }
  }

  const tx = createTransactionRecord({
    type,
    fromId,
    toId,
    amount,
    actorId,
    createdAt: nextTimestamp(room),
    note,
    propertyId: before.id,
    propertyBefore: before,
  });

  return {
    ...room,
    meta: { ...room.meta, bankBalance },
    players,
    properties: { ...room.properties, [after.id]: after },
    transactions: { ...room.transactions, [tx.id]: tx },
  };
}

/** Bank sells an unowned property. A player may buy for themselves at the list price. */
export function assignProperty(
  room: RoomState,
  input: { propertyId: string; playerId: string; amount: number; actorId: string }
): RoomState {
  const before = requireProperty(room, input.propertyId);
  const selfBuy = input.actorId !== room.meta.bankerId && input.playerId === input.actorId;
  if (!selfBuy) requireBanker(room, input.actorId);
  if (before.ownerId) {
    throw new LedgerError('PROPERTY_OWNED', `${before.name} already has an owner.`);
  }
  assertAmount(input.amount);
  if (selfBuy && input.amount !== before.price) {
    throw new LedgerError('INVALID_AMOUNT', `${before.name} sells at its list price. Ask the Banker for another.`);
  }
  const player = requireActivePlayer(room.players, input.playerId, 'Player');
  return commitChange(room, {
    type: 'property',
    fromId: player.id,
    toId: 'BANK',
    amount: input.amount,
    actorId: input.actorId,
    before,
    after: { ...before, ownerId: player.id, pricePaid: input.amount },
    note: before.name,
  });
}

/** Change owner between players. With an amount, the new owner pays the old one. */
export function moveProperty(
  room: RoomState,
  input: { propertyId: string; playerId: string; amount?: number; actorId: string }
): RoomState {
  const before = requireProperty(room, input.propertyId);
  requireBanker(room, input.actorId);
  const amount = input.amount ?? 0;
  assertAmount(amount);
  const ownerId = requireOwner(before);
  requireClear(room, before);
  const player = requireActivePlayer(room.players, input.playerId, 'Player');
  if (player.id === ownerId) {
    throw new LedgerError('PROPERTY_OWNED', `${player.name} already owns ${before.name}.`);
  }
  return commitChange(room, {
    type: 'property',
    // `fromId` is the payer when money changes hands, otherwise the old owner.
    fromId: amount > 0 ? player.id : ownerId,
    toId: amount > 0 ? ownerId : player.id,
    amount,
    actorId: input.actorId,
    before,
    after: { ...before, ownerId: player.id, ...(amount > 0 ? { pricePaid: amount } : {}) },
    note: before.name,
  });
}

export function returnProperty(
  room: RoomState,
  input: { propertyId: string; refund: number; actorId: string }
): RoomState {
  const before = requireProperty(room, input.propertyId);
  requireBanker(room, input.actorId);
  const ownerId = requireOwner(before);
  requireClear(room, before);
  assertAmount(input.refund);
  return commitChange(room, {
    type: 'property',
    fromId: 'BANK',
    toId: ownerId,
    amount: input.refund,
    actorId: input.actorId,
    before,
    after: unownedProperty(before),
    note: before.name,
  });
}

/** Buy (level up) or sell (level down) houses and hotel. Owners may only buy. */
export function setPropertyLevel(
  room: RoomState,
  input: { propertyId: string; level: number; amount: number; actorId: string }
): RoomState {
  const before = requireProperty(room, input.propertyId);
  const ownerId = requireOwner(before);
  const { level } = input;
  if (!Number.isInteger(level) || level < 0 || level > HOTEL_LEVEL || level === before.level) {
    throw new LedgerError('INVALID_LEVEL', `Choose a different building level for ${before.name}.`);
  }
  assertAmount(input.amount);
  const up = level > before.level;
  const byOwner = input.actorId !== room.meta.bankerId;
  if (!byOwner || input.actorId !== ownerId || !up) requireBanker(room, input.actorId);
  if (up && before.color === 'white') {
    throw new LedgerError('INVALID_LEVEL', 'White properties cannot have buildings.');
  }
  if (byOwner) {
    requireClear(room, before);
    if (input.amount === 0) {
      throw new LedgerError('INVALID_AMOUNT', 'Enter what the building costs.');
    }
  }
  return commitChange(room, {
    type: 'building',
    fromId: up ? ownerId : 'BANK',
    toId: up ? 'BANK' : ownerId,
    amount: input.amount,
    actorId: input.actorId,
    before,
    after: {
      ...before,
      level,
      buildingSpend: up
        ? before.buildingSpend + input.amount
        : Math.round((before.buildingSpend * level) / before.level),
    },
    note: `${before.name}: ${levelLabel(level) || 'No buildings'}`,
  });
}
