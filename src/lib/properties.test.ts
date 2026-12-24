import { describe, it, expect } from 'vitest';
import { createInitialRoom, joinOrReclaimPlayer, startGame, selectLobbyBanker } from './ledger';
import { buildPropertyMap, DEFAULT_PROPERTIES } from './propertyCatalog';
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
