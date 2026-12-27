export type PlayerStatus = 'active' | 'bankrupt' | 'removed';
export type RoomStatus = 'lobby' | 'active' | 'ended';

export type PlayerColorId =
  | 'red'
  | 'blue'
  | 'green'
  | 'yellow'
  | 'orange'
  | 'purple'
  | 'pink'
  | 'black';

export type TransactionType =
  | 'transfer'
  | 'bank_pay'
  | 'pass_start'
  | 'mortgage'
  | 'unmortgage'
  | 'club'
  | 'rest_house'
  | 'jail'
  | 'bankrupt'
  | 'remove'
  | 'undo'
  | 'end_game'
  | 'reopen_game'
  | 'property'
  | 'building';

export interface RoomMeta {
  code: string;
  createdAt: number;
  creatorId: string;
  bankerId: string;
  status: RoomStatus;
  endedAt?: number;
  includeAssetValues?: boolean;
  trackProperties?: boolean;
  currencySymbol: string;
  currencyLocale: string;
  startingCash: number;
  bankStartingCash: number;
  bankBalance: number;
  negativeLimit: number;
  passStartAmount: number;
  mortgageInterestPct: 0 | 10;
  clubAmount?: number;
  restHouseAmount?: number;
  jailAmount?: number;
}

export interface Player {
  id: string;
  name: string;
  color?: PlayerColorId;
  balance: number;
  status: PlayerStatus;
  joinedAt: number;
  finalPropertyValue?: number;
  finalBuildingValue?: number;
}

export type PropertyColor = 'red' | 'green' | 'blue' | 'orange' | 'white';

export interface Property {
  id: string;
  name: string;
  price: number;
  color?: PropertyColor;
  /** White properties sharing a number form a combo (special rule on the card). */
  pair?: number;
  /** Absent while the Bank holds it. */
  ownerId?: string;
  /** 0 bare, 1-3 houses, 4 hotel. */
  level: number;
  buildingSpend: number;
  pricePaid?: number;
}

export interface PropertyInput {
  name: string;
  price: number;
  color?: PropertyColor;
  pair?: number;
}

export interface Mortgage {
  id: string;
  playerId: string;
  propertyId?: string;
  propertyName: string;
  principal: number;
  payoffAmount: number;
  active: boolean;
  createdAt: number;
  clearedAt: number | null;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  fromId: string;
  toId: string;
  amount: number;
  note?: string;
  mortgageId?: string;
  propertyId?: string;
  /** Snapshot before a property change, used by Undo. */
  propertyBefore?: Property;
  splits?: Record<string, number>;
  actorId: string;
  createdAt: number;
  undone: boolean;
  reversesTxId: string | null;
}

export interface RoomState {
  meta: RoomMeta;
  players: Record<string, Player>;
  mortgages: Record<string, Mortgage>;
  properties?: Record<string, Property>;
  transactions: Record<string, Transaction>;
}

export interface LocalSession {
  roomCode: string;
  playerId: string;
  playerName: string;
  spectator?: boolean;
}

export interface CreateRoomInput {
  creatorName: string;
  creatorColor?: PlayerColorId;
  currencySymbol: string;
  currencyLocale?: string;
  startingCash: number;
  bankStartingCash: number;
  negativeLimit: number;
  passStartAmount: number;
  mortgageInterestPct: 0 | 10;
  clubAmount?: number;
  restHouseAmount?: number;
  jailAmount?: number;
  includeAssetValues?: boolean;
  /** Present means property tracking is on. */
  properties?: PropertyInput[];
  code?: string;
  creatorId?: string;
}
