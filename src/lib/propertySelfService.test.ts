import { describe, it, expect } from 'vitest';
import {
  createInitialRoom,
  joinOrReclaimPlayer,
  startGame,
  selectLobbyBanker,
  undoLastTransaction,
  issueMortgage,
} from './ledger';
import { assignProperty, moveProperty, setPropertyLevel } from './propertyActions';
import {
  canBuild,
  DEFAULT_PROPERTIES,
  HOTEL_LEVEL,
  propertyChangeTitle,
  returnRefund,
  saleRefund,
} from './propertyCatalog';
import { computeRoomStats } from './stats';
import type { RoomState } from '../types/game';

const banker = 'p-creator';
const raj = 'p-raj';
const priya = 'p-priya';
// p01 Mumbai 8500, p02 Ahmedabad 4000, p22 Railway 9500 (white)

function start(): RoomState {
  let room = createInitialRoom({
    creatorId: banker,
    creatorName: 'Aarav',
    currencySymbol: '₹',
    startingCash: 15000,
    bankStartingCash: 100000,
    negativeLimit: 5000,
    passStartAmount: 2000,
    mortgageInterestPct: 10,
    code: 'AB23CD',
    properties: DEFAULT_PROPERTIES,
  });
  room = joinOrReclaimPlayer(room, { playerId: raj, name: 'Raj' }).room;
  room = joinOrReclaimPlayer(room, { playerId: priya, name: 'Priya' }).room;
  room = selectLobbyBanker(room, { bankerId: banker, actorId: banker });
  return startGame(room, { actorId: banker });
}

const buy = (room: RoomState, propertyId = 'p02', amount = 4000) =>
  assignProperty(room, { propertyId, playerId: raj, amount, actorId: raj });
const build = (room: RoomState, over: Partial<Parameters<typeof setPropertyLevel>[1]> = {}) =>
  setPropertyLevel(room, { propertyId: 'p02', level: 1, amount: 1000, actorId: raj, ...over });
const sell = (room: RoomState, amount: number, actorId = banker) =>
  moveProperty(room, { propertyId: 'p02', playerId: priya, amount, actorId });
const balances = (room: RoomState) => [
  room.players[raj].balance,
  room.players[priya].balance,
  room.meta.bankBalance,
];
const lastTx = (room: RoomState) =>
  Object.values(room.transactions ?? {}).sort((a, b) => b.createdAt - a.createdAt)[0];

describe('players buy for themselves', () => {
  it('charges the list price', () => {
    const room = buy(start());
    expect(room.properties?.p02.ownerId).toBe(raj);
    expect(room.players[raj].balance).toBe(11000);
    expect(lastTx(room)).toMatchObject({ type: 'property', fromId: raj, toId: 'BANK', amount: 4000 });
  });

  it('refuses another price', () => {
    expect(() => buy(start(), 'p02', 0)).toThrow(/list price/);
  });

  it('refuses buying for someone else', () => {
    expect(() =>
      assignProperty(start(), { propertyId: 'p02', playerId: priya, amount: 4000, actorId: raj })
    ).toThrow(/Only the current Banker/);
  });

  it('refuses a second buyer', () => {
    expect(() =>
      assignProperty(buy(start()), { propertyId: 'p02', playerId: priya, amount: 4000, actorId: priya })
    ).toThrow(/already has an owner/);
  });
});

describe('players build for themselves', () => {
  it('raises the level and charges the owner', () => {
    const room = build(buy(start()));
    expect(room.properties?.p02).toMatchObject({ level: 1, buildingSpend: 1000 });
    expect(room.players[raj].balance).toBe(10000);
  });

  it('refuses someone else’s property', () => {
    expect(() => build(buy(start()), { actorId: priya })).toThrow(/Only the current Banker/);
  });

  it('refuses selling houses back', () => {
    expect(() => build(build(buy(start())), { level: 0 })).toThrow(/Only the current Banker/);
  });

  it('refuses a free building', () => {
    expect(() => build(buy(start()), { amount: 0 })).toThrow(/costs/);
  });

  it('refuses a mortgaged property', () => {
    const room = issueMortgage(buy(start()), {
      playerId: raj, propertyName: '', propertyId: 'p02', principal: 100, actorId: banker,
    });
    expect(() => build(room)).toThrow(/mortgage/);
  });

  it('refuses new buildings on white, for the Banker too, but lets old ones be sold', () => {
    const room = assignProperty(start(), { propertyId: 'p22', playerId: raj, amount: 0, actorId: banker });
    expect(() => build(room, { propertyId: 'p22', actorId: banker })).toThrow(/White/);
    const old = {
      ...room,
      properties: { ...room.properties, p22: { ...room.properties!.p22, level: 1, buildingSpend: 500 } },
    };
    expect(build(old, { propertyId: 'p22', level: 0, amount: 250, actorId: banker }).properties?.p22.level).toBe(0);
  });
});

describe('selling between players', () => {
  it('moves money from buyer to seller and leaves the Bank alone', () => {
    const owned = buy(start());
    const room = sell(owned, 6000);
    expect(room.properties?.p02).toMatchObject({ ownerId: priya, pricePaid: 6000 });
    expect(balances(room)).toEqual([17000, 9000, owned.meta.bankBalance]);
    expect(propertyChangeTitle(lastTx(room), 'Priya', 'Raj')).toBe('Raj → Priya');
    expect(computeRoomStats(room, raj).personal.earned).toBe(6000);
    expect(computeRoomStats(room, priya).personal.spent).toBe(6000);
  });

  it('keeps a free move as before', () => {
    const room = sell(buy(start()), 0);
    expect(room.properties?.p02.pricePaid).toBe(4000);
    expect(propertyChangeTitle(lastTx(room), 'Raj', 'Priya')).toBe('Raj → Priya');
  });

  it('formats building step deltas clearly for houses and hotels', () => {
    const firstHouse = build(buy(start()));
    expect(propertyChangeTitle(lastTx(firstHouse), 'Raj', 'Bank')).toBe('Raj built 1 house');
    const secondHouse = build(firstHouse, { propertyId: 'p02', level: 2, amount: 500, actorId: raj });
    expect(propertyChangeTitle(lastTx(secondHouse), 'Raj', 'Bank')).toBe('Raj built 1 house');
    const hotel = build(secondHouse, { propertyId: 'p02', level: 4, amount: 1000, actorId: raj });
    expect(propertyChangeTitle(lastTx(hotel), 'Raj', 'Bank')).toBe('Raj built a hotel');
  });

  it('is Banker only', () => {
    expect(() => sell(buy(start()), 100, raj)).toThrow(/Only the current Banker/);
  });

  it('respects the buyer’s debt limit', () => {
    expect(() => sell(buy(start()), 20001)).toThrow();
  });

  it('is undone on both sides', () => {
    const owned = buy(start());
    const room = undoLastTransaction(sell(owned, 6000), { actorId: banker });
    expect(balances(room)).toEqual(balances(owned));
    expect(room.properties?.p02).toEqual(owned.properties?.p02);
  });
});

describe('Banker undo of player actions', () => {
  it('returns the money for a build, then the buy', () => {
    const fresh = start();
    const built = build(buy(fresh));
    const room = undoLastTransaction(undoLastTransaction(built, { actorId: banker }), { actorId: banker });
    expect(balances(room)).toEqual(balances(fresh));
    expect(room.properties?.p02.ownerId).toBeUndefined();
  });
});

describe('pre-filled refunds', () => {
  const mumbai = { id: 'p01', name: 'Mumbai', price: 8500, level: 2, buildingSpend: 3000 };

  it('returns list price plus half the building spend', () => {
    expect(returnRefund(mumbai)).toBe(10000);
    expect(returnRefund({ ...mumbai, level: 0, buildingSpend: 0 })).toBe(8500);
    expect(returnRefund({ ...mumbai, buildingSpend: 3001 })).toBe(10000);
  });

  it('pays half of the spend being removed', () => {
    expect(saleRefund(mumbai, 0)).toBe(1500);
    expect(saleRefund(mumbai, 1)).toBe(750);
  });
});

describe('starting the game', () => {
  function lobby() {
    let room = createInitialRoom({
      creatorId: banker,
      creatorName: 'Aarav',
      currencySymbol: '₹',
      startingCash: 15000,
      bankStartingCash: 100000,
      negativeLimit: 2000,
      passStartAmount: 1500,
      mortgageInterestPct: 10,
      code: 'AB23CD',
    });
    room = joinOrReclaimPlayer(room, { playerId: raj, name: 'Raj' }).room;
    return selectLobbyBanker(room, { bankerId: raj, actorId: banker });
  }

  it('is for the room creator only, even when someone else is Banker', () => {
    expect(() => startGame(lobby(), { actorId: raj })).toThrow(/room creator/);
    expect(startGame(lobby(), { actorId: banker }).meta.status).toBe('active');
  });
});

describe('an inactive Banker', () => {
  it('cannot change buildings', () => {
    const owned = buy(start());
    const gone = {
      ...owned,
      players: { ...owned.players, [banker]: { ...owned.players[banker], status: 'removed' as const } },
    };
    expect(() => build(gone, { actorId: banker })).toThrow(/active/i);
  });
});

describe('canBuild', () => {
  const property = (room: RoomState) => Object.values(room.properties!).find((p) => p.ownerId === raj)!;

  it('allows an owned colour property below hotel, with no mortgage', () => {
    const owned = buy(start());
    expect(canBuild(owned, property(owned))).toBe(true);
    expect(canBuild(owned, { ...property(owned), level: HOTEL_LEVEL })).toBe(false);
    expect(canBuild(owned, { ...property(owned), color: 'white' })).toBe(false);
    expect(canBuild(owned, { ...property(owned), ownerId: undefined })).toBe(false);
  });
});
