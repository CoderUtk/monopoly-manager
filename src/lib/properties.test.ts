import { describe, it, expect } from 'vitest';
import {
  createInitialRoom,
  joinOrReclaimPlayer,
  startGame,
  selectLobbyBanker,
  undoLastTransaction,
  applyPayment,
  issueMortgage,
  markPlayerExit,
} from './ledger';
import { assignProperty, moveProperty, returnProperty, setPropertyLevel } from './propertyActions';
import { computeRoomStats } from './stats';
import { assetPrefill, buildPropertyMap, DEFAULT_PROPERTIES } from './propertyCatalog';
import { computePropertyStats } from './propertyStats';
import { applyRoomTransactionCallback } from './roomStore';
import type { PropertyInput, RoomState } from '../types/game';

const actor = 'p-creator';

function makeRoom(properties?: PropertyInput[]): RoomState {
  let room = createInitialRoom({
    creatorId: actor,
    creatorName: 'Aarav',
    currencySymbol: '₹',
    startingCash: 15000,
    bankStartingCash: 100000,
    negativeLimit: 5000,
    passStartAmount: 2000,
    mortgageInterestPct: 10,
    code: 'AB23CD',
    properties,
  });
  room = joinOrReclaimPlayer(room, { playerId: 'p-raj', name: 'Raj' }).room;
  room = joinOrReclaimPlayer(room, { playerId: 'p-priya', name: 'Priya' }).room;
  room = selectLobbyBanker(room, { bankerId: actor, actorId: actor });
  return startGame(room, { actorId: actor });
}

describe('property catalog and room setup', () => {
  it('has 26 default properties', () => {
    const map = buildPropertyMap(DEFAULT_PROPERTIES);
    expect(Object.keys(map)).toHaveLength(26);
    expect(map.p01).toEqual({ id: 'p01', name: 'Mumbai', price: 8500, level: 0, buildingSpend: 0 });
  });

  it.each([
    [[], /at least one/i],
    [[{ name: ' ', price: 1 }], /name/i],
    [[{ name: 'Goa', price: 1 }, { name: 'goa', price: 2 }], /twice/i],
    [[{ name: 'Goa', price: NaN }], /price/i],
    [Array.from({ length: 61 }, (_, i) => ({ name: `n${i}`, price: 1 })), /60/],
  ])('rejects a bad list %#', (list, message) => {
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
    const { properties: _properties, ...legacy } = makeRoom();
    expect(applyRoomTransactionCallback(legacy, (r) => r).value?.properties).toEqual({});
  });
});

const base = () => makeRoom(DEFAULT_PROPERTIES);
const owned = () =>
  assignProperty(base(), { propertyId: 'p01', playerId: 'p-raj', amount: 8500, actorId: actor });

describe('property actions', () => {
  it('assign charges the player and the Bank receives it', () => {
    const room = owned();
    expect(room.players['p-raj'].balance).toBe(6500);
    expect(room.meta.bankBalance).toBe(108500);
    expect(room.properties?.p01).toMatchObject({ ownerId: 'p-raj', pricePaid: 8500 });
    expect(computeRoomStats(room, 'p-raj').personal.spent).toBe(8500);
  });

  it('refuses an owned property, an unaffordable one, and a non-Banker', () => {
    expect(() =>
      assignProperty(owned(), { propertyId: 'p01', playerId: 'p-priya', amount: 100, actorId: actor })
    ).toThrow(/already/i);
    expect(() =>
      assignProperty(base(), { propertyId: 'p01', playerId: 'p-raj', amount: 99999, actorId: actor })
    ).toThrow(/balance|limit/i);
    expect(() =>
      assignProperty(base(), { propertyId: 'p01', playerId: 'p-raj', amount: 1, actorId: 'p-raj' })
    ).toThrow(/banker/i);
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

  it('refuses a level that is out of range or unchanged', () => {
    for (const level of [0, 5]) {
      expect(() =>
        setPropertyLevel(owned(), { propertyId: 'p01', level, amount: 0, actorId: actor })
      ).toThrow(/level/i);
    }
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
    const room: RoomState = {
      ...owned(),
      mortgages: {
        m1: {
          id: 'm1', playerId: 'p-raj', propertyId: 'p01', propertyName: 'Mumbai',
          principal: 1, payoffAmount: 1, active: true, createdAt: 1, clearedAt: null,
        },
      },
    };
    expect(() => moveProperty(room, { propertyId: 'p01', playerId: 'p-priya', actorId: actor })).toThrow(/mortgage/i);
    expect(() => returnProperty(room, { propertyId: 'p01', refund: 0, actorId: actor })).toThrow(/mortgage/i);
  });
});

const rent = (room: RoomState, toId: string) =>
  applyPayment(room, {
    fromId: 'p-priya', toId, amount: 500, actorId: 'p-priya', note: 'Rent', propertyId: 'p01',
  });

describe('rent tagged with a property', () => {
  it('stores the property on rent', () => {
    expect(Object.values(rent(owned(), 'p-raj').transactions).pop()).toMatchObject({
      propertyId: 'p01', note: 'Rent',
    });
  });

  it('refuses rent for a property the recipient no longer owns', () => {
    const moved = moveProperty(owned(), { propertyId: 'p01', playerId: actor, actorId: actor });
    expect(() => rent(moved, 'p-raj')).toThrow(/does not own/);
    expect(() => rent(owned(), 'BANK')).toThrow(/does not own/);
  });
});

const mortgage = (room: RoomState, playerId = 'p-raj') =>
  issueMortgage(room, { playerId, propertyId: 'p01', principal: 1000, actorId: actor });

describe('mortgages and exit with properties', () => {
  it('mortgages an owned property once', () => {
    const room = mortgage(owned());
    expect(Object.values(room.mortgages)[0]).toMatchObject({ propertyId: 'p01', propertyName: 'Mumbai' });
    expect(() => mortgage(room)).toThrow(/already mortgaged/i);
    expect(() => mortgage(owned(), 'p-priya')).toThrow(/does not own/i);
  });

  it('keeps free-text mortgages when tracking is off', () => {
    const room = issueMortgage(makeRoom(), {
      playerId: 'p-raj', propertyName: 'Goa', principal: 1000, actorId: actor,
    });
    expect(Object.values(room.mortgages)[0].propertyName).toBe('Goa');
  });

  it('returns a leaver’s properties to the Bank', () => {
    const room = markPlayerExit(owned(), { targetPlayerId: 'p-raj', status: 'bankrupt', actorId: actor });
    expect(room.properties?.p01).toEqual(base().properties?.p01);
  });
});

describe('property statistics', () => {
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
});

describe('undo restores every property action', () => {
  const hotel = () =>
    setPropertyLevel(owned(), { propertyId: 'p01', level: 4, amount: 3000, actorId: actor });
  const snapshot = (room: RoomState) => ({
    properties: room.properties,
    bank: room.meta.bankBalance,
    balances: Object.values(room.players).map((p) => p.balance),
  });

  it.each<[string, () => RoomState, (room: RoomState) => RoomState]>([
    ['level up', owned, (r) => setPropertyLevel(r, { propertyId: 'p01', level: 2, amount: 2000, actorId: actor })],
    ['level down', hotel, (r) => setPropertyLevel(r, { propertyId: 'p01', level: 1, amount: 700, actorId: actor })],
    ['move', hotel, (r) => moveProperty(r, { propertyId: 'p01', playerId: 'p-priya', actorId: actor })],
    ['return', hotel, (r) => returnProperty(r, { propertyId: 'p01', refund: 1200, actorId: actor })],
  ])('%s', (_name, setup, act) => {
    const before = setup();
    const after = undoLastTransaction(act(before), { actorId: actor });
    expect(snapshot(after)).toEqual(snapshot(before));
  });

  it('refuses a house the owner cannot afford', () => {
    expect(() =>
      setPropertyLevel(owned(), { propertyId: 'p01', level: 1, amount: 99999, actorId: actor })
    ).toThrow(/balance|limit/i);
  });
});
