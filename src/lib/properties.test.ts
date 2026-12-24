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
import { assetPrefill, buildPropertyMap, DEFAULT_PROPERTIES, hasDoubleRent, holdsCombo } from './propertyCatalog';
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
    expect(map.p01).toEqual({ id: 'p01', name: 'Mumbai', price: 8500, color: 'red', level: 0, buildingSpend: 0 });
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

describe('property colours', () => {
  const give = (room: RoomState, ...ids: string[]) =>
    ids.reduce(
      (next, propertyId) =>
        assignProperty(next, { propertyId, playerId: 'p-raj', amount: 0, actorId: actor }),
      room
    );

  it('ships the board colours, and Ahmedabad at 4000', () => {
    const map = buildPropertyMap(DEFAULT_PROPERTIES);
    expect(map.p02).toMatchObject({ name: 'Ahmedabad', price: 4000, color: 'red' });
    expect(map.p21).toMatchObject({ name: 'Air India', color: 'white' });
  });

  it('keeps the colour when a property goes back to the Bank', () => {
    const room = returnProperty(give(base(), 'p01'), { propertyId: 'p01', refund: 0, actorId: actor });
    expect(room.properties?.p01.color).toBe('red');
  });

  it('doubles rent only for a bare property in a set of three', () => {
    expect(hasDoubleRent(give(base(), 'p01', 'p02'), 'p01')).toBe(false);
    const set = give(base(), 'p01', 'p02', 'p03');
    expect(hasDoubleRent(set, 'p01')).toBe(true);
    const built = setPropertyLevel(set, { propertyId: 'p01', level: 1, amount: 0, actorId: actor });
    expect(hasDoubleRent(built, 'p01')).toBe(false);
  });

  it('never doubles white properties by colour', () => {
    expect(hasDoubleRent(give(base(), 'p21', 'p22', 'p23'), 'p21')).toBe(false);
  });
});

describe('white property combos', () => {
  const give = (room: RoomState, propertyId: string, playerId = 'p-raj') =>
    assignProperty(room, { propertyId, playerId, amount: 0, actorId: actor });

  it('ships the three board combos', () => {
    const map = buildPropertyMap(DEFAULT_PROPERTIES);
    const partners = (name: string) => {
      const pair = Object.values(map).find((p) => p.name === name)?.pair;
      return Object.values(map).filter((p) => p.pair === pair).map((p) => p.name).sort();
    };
    expect(partners('Motor Boat')).toEqual(['Electric Company', 'Motor Boat']);
    expect(partners('Railway')).toEqual(['BEST', 'Railway']);
    expect(partners('Air India')).toEqual(['Air India', 'Water Works']);
  });

  it('marks a combo only when one player holds both, and never doubles it', () => {
    const one = give(base(), 'p23');
    expect(holdsCombo(one, 'p23')).toBe(false);
    expect(holdsCombo(give(one, 'p26', 'p-priya'), 'p23')).toBe(false);
    const both = give(one, 'p26');
    expect(holdsCombo(both, 'p23')).toBe(true);
    expect(hasDoubleRent(both, 'p23')).toBe(false);
  });

  it('keeps the creator’s combo choice, for white properties only', () => {
    const map = buildPropertyMap([
      { name: 'A', price: 1, color: 'white', pair: 2 },
      { name: 'B', price: 1, color: 'red', pair: 2 },
    ]);
    expect(map.p01.pair).toBe(2);
    expect(map.p02).not.toHaveProperty('pair');
  });
});

describe('colour and combo edge cases', () => {
  const give = (room: RoomState, ids: string[], playerId = 'p-raj') =>
    ids.reduce(
      (next, propertyId) => assignProperty(next, { propertyId, playerId, amount: 0, actorId: actor }),
      room
    );
  const start = () => makeRoom(DEFAULT_PROPERTIES);

  // Prices and colours as printed on the board, except Ahmedabad (misprint, really 4000).
  it('matches the board', () => {
    const map = buildPropertyMap(DEFAULT_PROPERTIES);
    const prices = (color: string) =>
      Object.values(map).filter((p) => p.color === color).map((p) => p.price);
    expect(prices('red')).toEqual([8500, 4000, 6500, 3500, 2500]);
    expect(prices('green')).toEqual([6000, 4000, 3000, 2500, 2500]);
    expect(prices('blue')).toEqual([4000, 3000, 2500, 2000, 1500]);
    expect(prices('orange')).toEqual([7000, 5000, 4000, 3300, 2200]);
    expect(prices('white')).toEqual([10500, 9500, 5500, 3500, 3200, 2500]);
  });

  it('keeps doubling with four or five of a colour', () => {
    const room = give(start(), ['p01', 'p02', 'p03', 'p04', 'p05']);
    expect(['p01', 'p04', 'p05'].map((id) => hasDoubleRent(room, id))).toEqual([true, true, true]);
  });

  it('needs three of the same colour, not three of any', () => {
    const room = give(start(), ['p01', 'p02', 'p06', 'p07']);
    expect(['p01', 'p02', 'p06', 'p07'].some((id) => hasDoubleRent(room, id))).toBe(false);
  });

  it('drops the marker when the set is broken by a move, a return or an undo', () => {
    const set = give(start(), ['p01', 'p02', 'p03']);
    const moved = moveProperty(set, { propertyId: 'p03', playerId: 'p-priya', actorId: actor });
    const returned = returnProperty(set, { propertyId: 'p03', refund: 0, actorId: actor });
    const undone = undoLastTransaction(set, { actorId: actor });
    expect([moved, returned, undone].map((room) => hasDoubleRent(room, 'p01'))).toEqual([false, false, false]);
  });

  it('keeps the other bare ones doubled when one of the set gets a house', () => {
    const built = setPropertyLevel(give(start(), ['p01', 'p02', 'p03']), {
      propertyId: 'p01', level: 2, amount: 0, actorId: actor,
    });
    expect(hasDoubleRent(built, 'p02')).toBe(true);
  });

  it('keeps colour and combo after the owner leaves', () => {
    const room = markPlayerExit(give(start(), ['p23', 'p26']), {
      targetPlayerId: 'p-raj', status: 'bankrupt', actorId: actor,
    });
    expect(room.properties?.p23).toEqual({
      id: 'p23', name: 'Motor Boat', price: 5500, color: 'white', pair: 1, level: 0, buildingSpend: 0,
    });
    expect(holdsCombo(room, 'p23')).toBe(false);
  });

  it('survives the database round trip', () => {
    const { value: stored } = applyRoomTransactionCallback(
      JSON.parse(JSON.stringify(give(start(), ['p23', 'p26']))),
      (room) => room,

    );
    expect(holdsCombo(stored!, 'p23')).toBe(true);
    expect(stored!.properties?.p01.color).toBe('red');
  });

  it('shows no markers in a room made before colours existed', () => {
    const plain = DEFAULT_PROPERTIES.map(({ name, price }) => ({ name, price }));
    const room = give(makeRoom(plain), ['p01', 'p02', 'p03', 'p23', 'p26']);
    expect(hasDoubleRent(room, 'p01')).toBe(false);
    expect(holdsCombo(room, 'p23')).toBe(false);
  });
});

describe('mortgaged properties and colour sets', () => {
  const give = (room: RoomState, ids: string[]) =>
    ids.reduce(
      (next, propertyId) => assignProperty(next, { propertyId, playerId: 'p-raj', amount: 0, actorId: actor }),
      room
    );
  const mortgage = (room: RoomState, propertyId: string) =>
    issueMortgage(room, { playerId: 'p-raj', propertyName: '', propertyId, principal: 100, actorId: actor });
  const start = () => makeRoom(DEFAULT_PROPERTIES);
  const doubled = (room: RoomState, ids: string[]) => ids.map((id) => hasDoubleRent(room, id));

  it('takes 2× off the whole set when fewer than three are left unmortgaged', () => {
    const room = mortgage(give(start(), ['p01', 'p02', 'p03']), 'p02');
    expect(doubled(room, ['p01', 'p02', 'p03'])).toEqual([false, false, false]);
  });

  it('keeps 2× on the others while three stay unmortgaged', () => {
    const room = mortgage(give(start(), ['p01', 'p02', 'p03', 'p04']), 'p02');
    expect(doubled(room, ['p01', 'p02', 'p03', 'p04'])).toEqual([true, false, true, true]);
  });

  it('breaks a combo while either half is mortgaged', () => {
    const room = mortgage(give(start(), ['p23', 'p26']), 'p23');
    expect([holdsCombo(room, 'p23'), holdsCombo(room, 'p26')]).toEqual([false, false]);
  });
});
