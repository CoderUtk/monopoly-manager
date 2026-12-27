import type {
  CreateRoomInput,
  Mortgage,
  Player,
  PlayerColorId,
  Property,
  RoomState,
  Transaction,
  TransactionType,
} from '../types/game';
import {
  getFirstAvailableColor,
  getTakenColorOwners,
  isValidPlayerColor,
} from './colors';
import { buildPropertyMap, isMortgaged, unownedProperty } from './propertyCatalog';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
export const MAX_PLAYERS = 4;
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PLAYER_NAME_LENGTH = 20;
const MAX_PROPERTY_NAME_LENGTH = 40;
export const DEFAULT_CLUB_AMOUNT = 100;
export const DEFAULT_REST_HOUSE_AMOUNT = 100;
export const DEFAULT_JAIL_AMOUNT = 500;
const UNDOABLE_TYPES: ReadonlySet<TransactionType> = new Set([
  'transfer',
  'bank_pay',
  'pass_start',
  'mortgage',
  'unmortgage',
  'club',
  'rest_house',
  'jail',
  'property',
  'building',
]);

const EDITABLE_TYPES: ReadonlySet<TransactionType> = new Set([
  'transfer',
  'bank_pay',
  'pass_start',
  'jail',
]);

export function isTransactionDeletable(tx: Transaction): boolean {
  return !tx.undone && UNDOABLE_TYPES.has(tx.type);
}

export function isTransactionEditable(tx: Transaction): boolean {
  return !tx.undone && EDITABLE_TYPES.has(tx.type);
}

/**
 * Domain error carrying a machine-readable code and user-facing message.
 */
export class LedgerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
    Object.setPrototypeOf(this, LedgerError.prototype);
  }
}

function generateId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Generate an unambiguous 6-character uppercase room code excluding O, 0, I, and 1.
 */
export function generateRoomCode(): string {
  const cryptoObj = globalThis.crypto;
  let code = '';
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(ROOM_CODE_LENGTH);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
    return code;
  }
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
    code += ROOM_CODE_ALPHABET[idx];
  }
  return code;
}

function assertNonNegativeInteger(value: number, code: string, label: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new LedgerError(code, `${label} must be a whole number of 0 or more.`);
  }
  return value;
}

function assertPositiveInteger(value: number, code: string, label: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new LedgerError(code, `${label} must be a whole number greater than 0.`);
  }
  return value;
}

function normalizePlayerName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_PLAYER_NAME_LENGTH) {
    throw new LedgerError(
      'INVALID_NAME',
      `Player name must be between 1 and ${MAX_PLAYER_NAME_LENGTH} characters.`
    );
  }
  return trimmed;
}

function getPlayersMap(room: RoomState): Record<string, Player> {
  return room.players ?? {};
}

function getMortgagesMap(room: RoomState): Record<string, Mortgage> {
  return room.mortgages ?? {};
}

function getTransactionsMap(room: RoomState): Record<string, Transaction> {
  return room.transactions ?? {};
}

export function requireActivePlayer(
  players: Record<string, Player>,
  playerId: string,
  roleLabel: string
): Player {
  const player = players[playerId];
  if (!player) {
    throw new LedgerError('PLAYER_NOT_FOUND', `${roleLabel} was not found in this room.`);
  }
  if (player.status !== 'active') {
    throw new LedgerError('PLAYER_NOT_ACTIVE', `${player.name} is no longer active in this game.`);
  }
  return player;
}

export function requireBanker(room: RoomState, actorId: string): Player {
  if (actorId !== room.meta.bankerId) {
    throw new LedgerError('BANKER_REQUIRED', 'Only the current Banker can perform this action.');
  }
  return requireActivePlayer(getPlayersMap(room), actorId, 'Banker');
}

export function nextTimestamp(room: RoomState): number {
  let maxTs = room.meta.createdAt ?? 0;
  for (const tx of Object.values(getTransactionsMap(room))) {
    if (tx.createdAt > maxTs) {
      maxTs = tx.createdAt;
    }
  }
  for (const mortgage of Object.values(getMortgagesMap(room))) {
    if (mortgage.createdAt > maxTs) {
      maxTs = mortgage.createdAt;
    }
  }
  return Math.max(Date.now(), maxTs + 1);
}

export function createTransactionRecord(params: {
  type: TransactionType;
  fromId: string;
  toId: string;
  amount: number;
  actorId: string;
  createdAt: number;
  note?: string;
  mortgageId?: string;
  splits?: Record<string, number>;
  propertyId?: string;
  propertyBefore?: Property;
  reversesTxId?: string | null;
}): Transaction {
  const tx: Transaction = {
    id: generateId(),
    type: params.type,
    fromId: params.fromId,
    toId: params.toId,
    amount: params.amount,
    actorId: params.actorId,
    createdAt: params.createdAt,
    undone: false,
    reversesTxId: params.reversesTxId ?? null,
  };
  const trimmedNote = params.note?.trim();
  if (trimmedNote) {
    tx.note = trimmedNote;
  }
  if (params.mortgageId) {
    tx.mortgageId = params.mortgageId;
  }
  if (params.splits) {
    tx.splits = params.splits;
  }
  if (params.propertyId) {
    tx.propertyId = params.propertyId;
  }
  if (params.propertyBefore) {
    tx.propertyBefore = params.propertyBefore;
  }
  return tx;
}

export function assertWithinNegativeLimit(
  player: Player,
  nextBalance: number,
  negativeLimit: number
): void {
  if (nextBalance < -negativeLimit) {
    throw new LedgerError(
      'INSUFFICIENT_FUNDS',
      `${player.name} does not have enough balance or debt limit for this transaction.`
    );
  }
}

export function assertBankHasFunds(room: RoomState, amount: number): void {
  if (room.meta.bankBalance < amount) {
    throw new LedgerError(
      'BANK_INSUFFICIENT_FUNDS',
      'Bank does not have enough balance for this payout.'
    );
  }
}

/**
 * Return true once 24 hours have elapsed since room creation.
 */
export function isRoomExpired(room: RoomState, now = Date.now()): boolean {
  const createdAt = room.meta.createdAt;
  return typeof createdAt === 'number' && Number.isFinite(createdAt) && now - createdAt >= ROOM_TTL_MS;
}

/**
 * Resolve effective room status, treating rooms past the 24-hour limit as ended.
 */
export function getEffectiveRoomStatus(
  room: RoomState,
  now = Date.now()
): RoomState['meta']['status'] {
  if (room.meta.status === 'ended' || isRoomExpired(room, now)) {
    return 'ended';
  }
  return room.meta.status;
}

function assertRoomNotExpired(room: RoomState, now = Date.now()): void {
  if (isRoomExpired(room, now)) {
    throw new LedgerError(
      'ROOM_EXPIRED',
      'This room has reached the 24-hour limit and is now read-only.'
    );
  }
}

export function requireActiveGame(room: RoomState): void {
  assertRoomNotExpired(room);
  if (room.meta.status === 'ended') {
    throw new LedgerError(
      'GAME_ENDED',
      'This game has already ended. Ask the Banker to reopen it to make changes.'
    );
  }
  if (room.meta.status !== 'active') {
    throw new LedgerError('GAME_NOT_STARTED', 'Choose a Banker and start the game first.');
  }
}

/**
 * Create a brand-new room in lobby state (awaiting players and Banker selection).
 */
export function createInitialRoom(input: CreateRoomInput): RoomState {
  const creatorName = normalizePlayerName(input.creatorName);
  const currencySymbol = input.currencySymbol.trim();
  if (!currencySymbol) {
    throw new LedgerError('INVALID_CURRENCY', 'Currency symbol is required.');
  }

  const startingCash = assertNonNegativeInteger(
    input.startingCash,
    'INVALID_STARTING_CASH',
    'Starting cash'
  );
  const bankStartingCash = assertNonNegativeInteger(
    input.bankStartingCash,
    'INVALID_BANK_STARTING_CASH',
    'Bank starting balance'
  );
  const negativeLimit = assertNonNegativeInteger(
    input.negativeLimit,
    'INVALID_NEGATIVE_LIMIT',
    'Negative limit'
  );
  const passStartAmount = assertNonNegativeInteger(
    input.passStartAmount,
    'INVALID_PASS_START',
    'Pass Start amount'
  );
  const clubAmount = assertNonNegativeInteger(
    input.clubAmount ?? DEFAULT_CLUB_AMOUNT,
    'INVALID_CLUB_AMOUNT',
    'Club amount'
  );
  const restHouseAmount = assertNonNegativeInteger(
    input.restHouseAmount ?? DEFAULT_REST_HOUSE_AMOUNT,
    'INVALID_REST_HOUSE_AMOUNT',
    'Rest House amount'
  );
  const jailAmount = assertNonNegativeInteger(
    input.jailAmount ?? DEFAULT_JAIL_AMOUNT,
    'INVALID_JAIL_AMOUNT',
    'Jail fine'
  );

  if (input.mortgageInterestPct !== 0 && input.mortgageInterestPct !== 10) {
    throw new LedgerError('INVALID_INTEREST', 'Mortgage interest must be 0% or 10%.');
  }

  let creatorColor: PlayerColorId;
  if (input.creatorColor !== undefined) {
    if (!isValidPlayerColor(input.creatorColor)) {
      throw new LedgerError('INVALID_COLOR', 'Choose one of the available player colors.');
    }
    creatorColor = input.creatorColor;
  } else {
    creatorColor = getFirstAvailableColor(undefined);
  }

  const code = (input.code ? input.code.trim().toUpperCase() : generateRoomCode());
  if (code.length !== ROOM_CODE_LENGTH) {
    throw new LedgerError('INVALID_ROOM_CODE', 'Room code must be 6 characters.');
  }

  const creatorId = input.creatorId?.trim() || generateId();
  const currencyLocale = input.currencyLocale?.trim() || (currencySymbol === '₹' ? 'en-IN' : 'en-US');
  const now = Date.now();
  const properties = input.properties ? buildPropertyMap(input.properties) : {};

  return {
    meta: {
      code,
      createdAt: now,
      creatorId,
      bankerId: '',
      status: 'lobby',
      currencySymbol,
      currencyLocale,
      startingCash,
      bankStartingCash,
      bankBalance: bankStartingCash,
      negativeLimit,
      passStartAmount,
      mortgageInterestPct: input.mortgageInterestPct,
      clubAmount,
      restHouseAmount,
      jailAmount,
      includeAssetValues: Boolean(input.includeAssetValues),
      trackProperties: Boolean(input.properties),
    },
    players: {
      [creatorId]: {
        id: creatorId,
        name: creatorName,
        color: creatorColor,
        balance: startingCash,
        status: 'active',
        joinedAt: now,
      },
    },
    mortgages: {},
    properties,
    transactions: {},
  };
}

/**
 * Add a new player seat (lobby only, up to 4 players) or reclaim an existing seat.
 */
export function joinOrReclaimPlayer(
  room: RoomState,
  input: { playerId: string; name: string; color?: PlayerColorId; reclaimPlayerId?: string }
): { room: RoomState; playerId: string } {
  const players = getPlayersMap(room);

  if (input.reclaimPlayerId) {
    const existing = players[input.reclaimPlayerId];
    if (!existing) {
      throw new LedgerError('PLAYER_NOT_FOUND', 'That seat could not be found in this room.');
    }
    if (existing.status === 'removed') {
      throw new LedgerError('PLAYER_REMOVED', `${existing.name} was removed and cannot be reclaimed.`);
    }
    return { room, playerId: existing.id };
  }

  assertRoomNotExpired(room);

  if (room.meta.status !== 'lobby') {
    throw new LedgerError(
      'GAME_ALREADY_STARTED',
      'This game has already started. Use Reclaim Seat to resume an existing player.'
    );
  }

  const activeSeatCount = Object.values(players).filter((p) => p.status !== 'removed').length;
  if (activeSeatCount >= MAX_PLAYERS) {
    throw new LedgerError('ROOM_FULL', `Room is full (maximum ${MAX_PLAYERS} players).`);
  }

  const trimmedName = normalizePlayerName(input.name);
  const normalizedKey = trimmedName.toLowerCase();
  const playerId = input.playerId.trim();
  if (!playerId) {
    throw new LedgerError('INVALID_PLAYER_ID', 'Player ID is required.');
  }
  if (players[playerId]) {
    throw new LedgerError('DUPLICATE_PLAYER_ID', 'This player ID is already seated in the room.');
  }

  for (const existing of Object.values(players)) {
    if (existing.status !== 'removed' && existing.name.trim().toLowerCase() === normalizedKey) {
      throw new LedgerError(
        'DUPLICATE_NAME',
        `"${existing.name}" is already in this room. Use Reclaim Seat to resume their wallet.`
      );
    }
  }

  let assignedColor: PlayerColorId;
  if (input.color !== undefined) {
    if (!isValidPlayerColor(input.color)) {
      throw new LedgerError('INVALID_COLOR', 'Choose one of the available player colors.');
    }
    const taken = getTakenColorOwners(players);
    if (taken[input.color]) {
      throw new LedgerError(
        'COLOR_TAKEN',
        `${taken[input.color]?.name ?? 'Another player'} already chose that color. Pick another color.`
      );
    }
    assignedColor = input.color;
  } else {
    assignedColor = getFirstAvailableColor(players);
  }

  const now = nextTimestamp(room);
  const newPlayer: Player = {
    id: playerId,
    name: trimmedName,
    color: assignedColor,
    balance: room.meta.startingCash,
    status: 'active',
    joinedAt: now,
  };

  return {
    playerId,
    room: {
      ...room,
      players: {
        ...players,
        [playerId]: newPlayer,
      },
    },
  };
}

/**
 * Select which joined active player will be Banker while still in lobby (any active player).
 */
export function selectLobbyBanker(
  room: RoomState,
  input: { bankerId: string; actorId: string }
): RoomState {
  assertRoomNotExpired(room);
  if (room.meta.status !== 'lobby') {
    throw new LedgerError('GAME_ALREADY_STARTED', 'Use Reassign Banker once the game has started.');
  }
  const players = getPlayersMap(room);
  requireActivePlayer(players, input.actorId, 'Actor');
  const chosen = requireActivePlayer(players, input.bankerId, 'Selected Banker');

  return {
    ...room,
    meta: {
      ...room.meta,
      bankerId: chosen.id,
    },
  };
}

/**
 * Lock in Banker (optional override) and transition room from lobby to active play (any active player).
 */
export function startGame(
  room: RoomState,
  input: { actorId: string; bankerId?: string }
): RoomState {
  assertRoomNotExpired(room);
  if (room.meta.status !== 'lobby') {
    throw new LedgerError('GAME_ALREADY_STARTED', 'Game has already started.');
  }
  const players = getPlayersMap(room);
  requireActivePlayer(players, input.actorId, 'Actor');
  if (input.actorId !== room.meta.creatorId) {
    throw new LedgerError('CREATOR_REQUIRED', 'Only the room creator can start the game.');
  }
  const chosenBankerId = input.bankerId?.trim() || room.meta.bankerId;
  if (!chosenBankerId) {
    throw new LedgerError('BANKER_REQUIRED', 'Choose a Banker before starting the game.');
  }
  const banker = requireActivePlayer(players, chosenBankerId, 'Banker');

  return {
    ...room,
    meta: {
      ...room.meta,
      bankerId: banker.id,
      status: 'active',
    },
  };
}

/**
 * Execute a direct player transfer, Bank payment, or Pass Start credit.
 */
export function applyPayment(
  room: RoomState,
  input: {
    fromId: string;
    toId: string;
    amount: number;
    actorId: string;
    note?: string;
    type?: 'transfer' | 'bank_pay' | 'pass_start';
    propertyId?: string;
  }
): RoomState {
  requireActiveGame(room);
  const type = input.type ?? 'transfer';
  const amount = assertPositiveInteger(input.amount, 'INVALID_AMOUNT', 'Payment amount');

  if (input.fromId === input.toId) {
    throw new LedgerError('SELF_PAY', 'Sender and recipient cannot be the same.');
  }

  const players = getPlayersMap(room);
  const transactions = getTransactionsMap(room);
  const now = nextTimestamp(room);

  if (type === 'bank_pay' || type === 'pass_start') {
    requireBanker(room, input.actorId);
    if (input.fromId !== 'BANK' || input.toId === 'BANK') {
      throw new LedgerError('INVALID_BANK_PAYOUT', 'Bank payouts must go from Bank to an active player.');
    }
    assertBankHasFunds(room, amount);
    const recipient = requireActivePlayer(players, input.toId, 'Recipient');
    const tx = createTransactionRecord({
      type,
      fromId: 'BANK',
      toId: recipient.id,
      amount,
      actorId: input.actorId,
      createdAt: now,
      note: input.note,
    });

    return {
      ...room,
      meta: {
        ...room.meta,
        bankBalance: room.meta.bankBalance - amount,
      },
      players: {
        ...players,
        [recipient.id]: {
          ...recipient,
          balance: recipient.balance + amount,
        },
      },
      transactions: {
        ...transactions,
        [tx.id]: tx,
      },
    };
  }

  if (input.fromId === 'BANK') {
    throw new LedgerError('BANKER_REQUIRED', 'Bank payouts must use bank_pay or pass_start.');
  }
  if (input.actorId !== input.fromId) {
    throw new LedgerError('UNAUTHORIZED', 'You can only send payments from your own wallet.');
  }

  const sender = requireActivePlayer(players, input.fromId, 'Sender');
  const nextSenderBalance = sender.balance - amount;
  assertWithinNegativeLimit(sender, nextSenderBalance, room.meta.negativeLimit);

  const nextPlayers: Record<string, Player> = {
    ...players,
    [sender.id]: {
      ...sender,
      balance: nextSenderBalance,
    },
  };

  let nextBankBalance = room.meta.bankBalance;
  if (input.toId === 'BANK') {
    nextBankBalance += amount;
  } else {
    const recipient = requireActivePlayer(players, input.toId, 'Recipient');
    nextPlayers[recipient.id] = {
      ...recipient,
      balance: recipient.balance + amount,
    };
  }

  if (input.propertyId) {
    const property = room.properties?.[input.propertyId];
    if (!property || property.ownerId !== input.toId) {
      const name = players[input.toId]?.name ?? 'The Bank';
      throw new LedgerError('NOT_OWNER', `${name} does not own that property.`);
    }
  }

  const tx = createTransactionRecord({
    type: 'transfer',
    fromId: sender.id,
    toId: input.toId,
    amount,
    actorId: input.actorId,
    createdAt: now,
    note: input.note,
    propertyId: input.propertyId,
  });

  return {
    ...room,
    meta: {
      ...room.meta,
      bankBalance: nextBankBalance,
    },
    players: nextPlayers,
    transactions: {
      ...transactions,
      [tx.id]: tx,
    },
  };
}

/**
 * Issue a mortgage from the Bank to an active player (Banker only).
 */
export function issueMortgage(
  room: RoomState,
  input: {
    playerId: string;
    principal: number;
    actorId: string;
    propertyName?: string;
    propertyId?: string;
  }
): RoomState {
  requireActiveGame(room);
  requireBanker(room, input.actorId);
  const players = getPlayersMap(room);
  const mortgages = getMortgagesMap(room);
  const transactions = getTransactionsMap(room);

  const player = requireActivePlayer(players, input.playerId, 'Player');
  let propertyName = (input.propertyName ?? '').trim();
  if (room.meta.trackProperties) {
    const property = room.properties?.[input.propertyId ?? ''];
    if (!property || property.ownerId !== player.id) {
      throw new LedgerError('NOT_OWNER', `${player.name} does not own that property.`);
    }
    if (isMortgaged(room, property.id)) {
      throw new LedgerError('PROPERTY_MORTGAGED', `${property.name} is already mortgaged.`);
    }
    propertyName = property.name;
  }
  if (propertyName.length < 1 || propertyName.length > MAX_PROPERTY_NAME_LENGTH) {
    throw new LedgerError(
      'INVALID_PROPERTY_NAME',
      `Property name must be between 1 and ${MAX_PROPERTY_NAME_LENGTH} characters.`
    );
  }
  const principal = assertPositiveInteger(input.principal, 'INVALID_AMOUNT', 'Mortgage amount');
  assertBankHasFunds(room, principal);
  const payoffAmount =
    room.meta.mortgageInterestPct === 10 ? Math.round(principal * 1.1) : principal;
  const now = nextTimestamp(room);

  const mortgage: Mortgage = {
    id: generateId(),
    playerId: player.id,
    propertyName,
    principal,
    payoffAmount,
    active: true,
    ...(room.meta.trackProperties ? { propertyId: input.propertyId } : {}),
    createdAt: now,
    clearedAt: null,
  };

  const tx = createTransactionRecord({
    type: 'mortgage',
    fromId: 'BANK',
    toId: player.id,
    amount: principal,
    actorId: input.actorId,
    createdAt: now,
    note: propertyName,
    mortgageId: mortgage.id,
  });

  return {
    ...room,
    meta: {
      ...room.meta,
      bankBalance: room.meta.bankBalance - principal,
    },
    players: {
      ...players,
      [player.id]: {
        ...player,
        balance: player.balance + principal,
      },
    },
    mortgages: {
      ...mortgages,
      [mortgage.id]: mortgage,
    },
    transactions: {
      ...transactions,
      [tx.id]: tx,
    },
  };
}

/**
 * Clear an active mortgage by deducting payoffAmount from the player (Banker only).
 */
export function clearMortgage(
  room: RoomState,
  input: { mortgageId: string; actorId: string }
): RoomState {
  requireActiveGame(room);
  requireBanker(room, input.actorId);
  const players = getPlayersMap(room);
  const mortgages = getMortgagesMap(room);
  const transactions = getTransactionsMap(room);

  const mortgage = mortgages[input.mortgageId];
  if (!mortgage) {
    throw new LedgerError('MORTGAGE_NOT_FOUND', 'Mortgage could not be found.');
  }
  if (!mortgage.active) {
    throw new LedgerError('MORTGAGE_ALREADY_CLEARED', 'This mortgage has already been cleared.');
  }

  const player = requireActivePlayer(players, mortgage.playerId, 'Player');
  const nextBalance = player.balance - mortgage.payoffAmount;
  assertWithinNegativeLimit(player, nextBalance, room.meta.negativeLimit);

  const now = nextTimestamp(room);
  const tx = createTransactionRecord({
    type: 'unmortgage',
    fromId: player.id,
    toId: 'BANK',
    amount: mortgage.payoffAmount,
    actorId: input.actorId,
    createdAt: now,
    note: mortgage.propertyName,
    mortgageId: mortgage.id,
  });

  return {
    ...room,
    meta: {
      ...room.meta,
      bankBalance: room.meta.bankBalance + mortgage.payoffAmount,
    },
    players: {
      ...players,
      [player.id]: {
        ...player,
        balance: nextBalance,
      },
    },
    mortgages: {
      ...mortgages,
      [mortgage.id]: {
        ...mortgage,
        active: false,
        clearedAt: now,
      },
    },
    transactions: {
      ...transactions,
      [tx.id]: tx,
    },
  };
}

/**
 * Mark an active player as bankrupt or removed, void their mortgages, and reassign Banker if needed.
 */
export function markPlayerExit(
  room: RoomState,
  input: { targetPlayerId: string; status: 'bankrupt' | 'removed'; actorId: string }
): RoomState {
  requireActiveGame(room);
  requireBanker(room, input.actorId);
  const players = getPlayersMap(room);
  const mortgages = getMortgagesMap(room);
  const transactions = getTransactionsMap(room);

  const target = requireActivePlayer(players, input.targetPlayerId, 'Player');
  const now = nextTimestamp(room);

  const nextPlayers: Record<string, Player> = {
    ...players,
    [target.id]: {
      ...target,
      balance: 0,
      status: input.status,
    },
  };

  const nextMortgages: Record<string, Mortgage> = { ...mortgages };
  for (const [id, mortgage] of Object.entries(mortgages)) {
    if (mortgage.playerId === target.id && mortgage.active) {
      nextMortgages[id] = {
        ...mortgage,
        active: false,
        clearedAt: now,
      };
    }
  }

  const nextProperties = Object.fromEntries(
    Object.entries(room.properties ?? {}).map(([id, property]) => [
      id,
      property.ownerId === target.id ? unownedProperty(property) : property,
    ])
  );

  let nextBankerId = room.meta.bankerId;
  if (target.id === room.meta.bankerId) {
    const nextActive = Object.values(nextPlayers)
      .filter((p) => p.status === 'active')
      .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))[0];
    nextBankerId = nextActive ? nextActive.id : '';
  }

  const tx = createTransactionRecord({
    type: input.status === 'bankrupt' ? 'bankrupt' : 'remove',
    fromId: target.id,
    toId: 'BANK',
    amount: 0,
    actorId: input.actorId,
    createdAt: now,
  });

  return {
    ...room,
    meta: {
      ...room.meta,
      bankerId: nextBankerId,
    },
    players: nextPlayers,
    mortgages: nextMortgages,
    properties: nextProperties,
    transactions: {
      ...transactions,
      [tx.id]: tx,
    },
  };
}

/**
 * Transfer the Banker role to any active player (current Banker, or any active player if Banker exited).
 */
export function reassignBanker(
  room: RoomState,
  input: { newBankerId: string; actorId: string }
): RoomState {
  assertRoomNotExpired(room);
  const players = getPlayersMap(room);
  requireActivePlayer(players, input.actorId, 'Actor');
  const currentBanker = room.meta.bankerId ? players[room.meta.bankerId] : undefined;
  const bankerActive = Boolean(currentBanker && currentBanker.status === 'active');

  if (bankerActive && input.actorId !== room.meta.bankerId) {
    throw new LedgerError('BANKER_REQUIRED', 'Only the current Banker can transfer the Banker role.');
  }
  const nextBanker = requireActivePlayer(players, input.newBankerId, 'New Banker');

  return {
    ...room,
    meta: {
      ...room.meta,
      bankerId: nextBanker.id,
    },
  };
}

/**
 * Rename an active player at the table (Banker only).
 */
export function renamePlayer(
  room: RoomState,
  input: { targetPlayerId: string; newName: string; actorId: string }
): RoomState {
  assertRoomNotExpired(room);
  requireBanker(room, input.actorId);
  const players = getPlayersMap(room);
  const target = requireActivePlayer(players, input.targetPlayerId, 'Player');
  const nextName = normalizePlayerName(input.newName);
  const normalizedKey = nextName.toLowerCase();

  for (const existing of Object.values(players)) {
    if (
      existing.id !== target.id &&
      existing.status !== 'removed' &&
      existing.name.trim().toLowerCase() === normalizedKey
    ) {
      throw new LedgerError('DUPLICATE_NAME', `"${existing.name}" is already used by another seat.`);
    }
  }

  return {
    ...room,
    players: {
      ...players,
      [target.id]: {
        ...target,
        name: nextName,
      },
    },
  };
}

export type BoardShortcutEvent = 'club' | 'rest_house' | 'jail';

/**
 * Apply a 1-tap Club, Rest House, or Jail shortcut transaction on behalf of an active player.
 */
export function applyBoardEvent(
  room: RoomState,
  input: { playerId: string; event: BoardShortcutEvent }
): RoomState {
  requireActiveGame(room);
  const players = getPlayersMap(room);
  const transactions = getTransactionsMap(room);
  const actor = requireActivePlayer(players, input.playerId, 'Player');
  const others = Object.values(players)
    .filter((p) => p.status === 'active' && p.id !== actor.id)
    .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  const now = nextTimestamp(room);

  if (input.event === 'jail') {
    const fine = room.meta.jailAmount ?? DEFAULT_JAIL_AMOUNT;
    if (fine <= 0) {
      throw new LedgerError('EVENT_DISABLED', 'Jail fine is disabled (set to 0 in room rules).');
    }
    const nextBalance = actor.balance - fine;
    assertWithinNegativeLimit(actor, nextBalance, room.meta.negativeLimit);

    const tx = createTransactionRecord({
      type: 'jail',
      fromId: actor.id,
      toId: 'BANK',
      amount: fine,
      actorId: actor.id,
      createdAt: now,
      note: 'Jail fine',
    });

    return {
      ...room,
      meta: {
        ...room.meta,
        bankBalance: room.meta.bankBalance + fine,
      },
      players: {
        ...players,
        [actor.id]: {
          ...actor,
          balance: nextBalance,
        },
      },
      transactions: {
        ...transactions,
        [tx.id]: tx,
      },
    };
  }

  if (others.length === 0) {
    throw new LedgerError('NO_OTHER_PLAYERS', 'Need at least one other active player at the table.');
  }

  const nextPlayers: Record<string, Player> = { ...players };
  const splits: Record<string, number> = {};

  if (input.event === 'club') {
    const perPlayer = room.meta.clubAmount ?? DEFAULT_CLUB_AMOUNT;
    if (perPlayer <= 0) {
      throw new LedgerError('EVENT_DISABLED', 'Club fee is disabled (set to 0 in room rules).');
    }
    const total = perPlayer * others.length;
    const nextActorBalance = actor.balance - total;
    assertWithinNegativeLimit(actor, nextActorBalance, room.meta.negativeLimit);

    nextPlayers[actor.id] = { ...actor, balance: nextActorBalance };
    splits[actor.id] = -total;
    for (const other of others) {
      nextPlayers[other.id] = { ...other, balance: other.balance + perPlayer };
      splits[other.id] = perPlayer;
    }

    const tx = createTransactionRecord({
      type: 'club',
      fromId: actor.id,
      toId: 'PLAYERS',
      amount: total,
      actorId: actor.id,
      createdAt: now,
      note: `Club (${others.length} × ${perPlayer})`,
      splits,
    });

    return {
      ...room,
      players: nextPlayers,
      transactions: {
        ...transactions,
        [tx.id]: tx,
      },
    };
  }

  // rest_house: collect perPlayer from each active other player
  const perPlayer = room.meta.restHouseAmount ?? DEFAULT_REST_HOUSE_AMOUNT;
  if (perPlayer <= 0) {
    throw new LedgerError('EVENT_DISABLED', 'Rest House reward is disabled (set to 0 in room rules).');
  }
  const total = perPlayer * others.length;

  for (const other of others) {
    const nextOtherBalance = other.balance - perPlayer;
    assertWithinNegativeLimit(other, nextOtherBalance, room.meta.negativeLimit);
    nextPlayers[other.id] = { ...other, balance: nextOtherBalance };
    splits[other.id] = -perPlayer;
  }
  nextPlayers[actor.id] = { ...actor, balance: actor.balance + total };
  splits[actor.id] = total;

  const tx = createTransactionRecord({
    type: 'rest_house',
    fromId: 'PLAYERS',
    toId: actor.id,
    amount: total,
    actorId: actor.id,
    createdAt: now,
    note: `Rest House (${others.length} × ${perPlayer})`,
    splits,
  });

  return {
    ...room,
    players: nextPlayers,
    transactions: {
      ...transactions,
      [tx.id]: tx,
    },
  };
}

function findMortgageForTx(
  mortgages: Record<string, Mortgage>,
  tx: Transaction,
  expectActive: boolean
): Mortgage | undefined {
  if (tx.mortgageId && mortgages[tx.mortgageId]) {
    return mortgages[tx.mortgageId];
  }
  const playerId = tx.type === 'mortgage' ? tx.toId : tx.fromId;
  return Object.values(mortgages).find(
    (m) => m.playerId === playerId && m.active === expectActive && m.propertyName === tx.note
  );
}

function getLatestNonUndoTransaction(room: RoomState): Transaction | null {
  return (
    Object.values(getTransactionsMap(room))
      .filter((tx) => !tx.undone && tx.type !== 'undo')
      .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))[0] ?? null
  );
}

/**
 * Return the latest transaction eligible for Undo, or null if blocked by a player exit.
 */
export function getLatestUndoableTransaction(room: RoomState): Transaction | null {
  const latest = getLatestNonUndoTransaction(room);
  if (!latest || latest.type === 'bankrupt' || latest.type === 'remove') {
    return null;
  }
  return UNDOABLE_TYPES.has(latest.type) ? latest : null;
}

/**
 * Reverse the financial, mortgage, and property effects of a single non-undone transaction.
 */
function reverseTransactionEffects(
  room: RoomState,
  candidate: Transaction,
  now: number,
  options: { removeCreatedMortgage: boolean }
): {
  nextBankBalance: number;
  nextPlayers: Record<string, Player>;
  nextMortgages: Record<string, Mortgage>;
  nextProperties: Record<string, Property> | undefined;
} {
  const players = getPlayersMap(room);
  const mortgages = getMortgagesMap(room);
  const nextPlayers: Record<string, Player> = { ...players };
  const nextMortgages: Record<string, Mortgage> = { ...mortgages };
  let nextBankBalance = room.meta.bankBalance;
  let nextProperties = room.properties;

  switch (candidate.type) {
    case 'transfer': {
      const originalSender = requireActivePlayer(players, candidate.fromId, 'Original sender');
      if (candidate.toId === 'BANK') {
        assertBankHasFunds(room, candidate.amount);
        nextBankBalance -= candidate.amount;
      } else {
        const originalRecipient = requireActivePlayer(players, candidate.toId, 'Original recipient');
        const revertedBalance = originalRecipient.balance - candidate.amount;
        assertWithinNegativeLimit(originalRecipient, revertedBalance, room.meta.negativeLimit);
        nextPlayers[originalRecipient.id] = {
          ...originalRecipient,
          balance: revertedBalance,
        };
      }
      nextPlayers[originalSender.id] = {
        ...originalSender,
        balance: originalSender.balance + candidate.amount,
      };
      break;
    }

    case 'bank_pay':
    case 'pass_start': {
      const originalRecipient = requireActivePlayer(players, candidate.toId, 'Original recipient');
      const revertedBalance = originalRecipient.balance - candidate.amount;
      assertWithinNegativeLimit(originalRecipient, revertedBalance, room.meta.negativeLimit);
      nextPlayers[originalRecipient.id] = {
        ...originalRecipient,
        balance: revertedBalance,
      };
      nextBankBalance += candidate.amount;
      break;
    }

    case 'mortgage': {
      const player = requireActivePlayer(players, candidate.toId, 'Player');
      const mortgage = findMortgageForTx(mortgages, candidate, true);
      if (!mortgage || !mortgage.active) {
        throw new LedgerError(
          'CANNOT_UNDO',
          'This mortgage has already been cleared and cannot be reversed.'
        );
      }
      const revertedBalance = player.balance - candidate.amount;
      assertWithinNegativeLimit(player, revertedBalance, room.meta.negativeLimit);
      nextPlayers[player.id] = {
        ...player,
        balance: revertedBalance,
      };
      if (options.removeCreatedMortgage) {
        delete nextMortgages[mortgage.id];
      } else {
        nextMortgages[mortgage.id] = {
          ...mortgage,
          active: false,
          clearedAt: now,
        };
      }
      nextBankBalance += candidate.amount;
      break;
    }

    case 'unmortgage': {
      const player = requireActivePlayer(players, candidate.fromId, 'Player');
      const mortgage = findMortgageForTx(mortgages, candidate, false);
      if (!mortgage || mortgage.active) {
        throw new LedgerError('CANNOT_UNDO', 'This mortgage state cannot be restored.');
      }
      assertBankHasFunds(room, candidate.amount);
      nextPlayers[player.id] = {
        ...player,
        balance: player.balance + candidate.amount,
      };
      nextMortgages[mortgage.id] = {
        ...mortgage,
        active: true,
        clearedAt: null,
      };
      nextBankBalance -= candidate.amount;
      break;
    }

    case 'jail': {
      const payer = requireActivePlayer(players, candidate.fromId, 'Original payer');
      assertBankHasFunds(room, candidate.amount);
      nextPlayers[payer.id] = {
        ...payer,
        balance: payer.balance + candidate.amount,
      };
      nextBankBalance -= candidate.amount;
      break;
    }

    case 'club':
    case 'rest_house': {
      const entries = Object.entries(candidate.splits ?? {});
      if (entries.length === 0) {
        throw new LedgerError('CANNOT_UNDO', 'Split details missing for this event.');
      }
      for (const [id, delta] of entries) {
        const participant = requireActivePlayer(players, id, 'Participant');
        const revertedBalance = participant.balance - delta;
        assertWithinNegativeLimit(participant, revertedBalance, room.meta.negativeLimit);
        nextPlayers[id] = {
          ...participant,
          balance: revertedBalance,
        };
      }
      break;
    }

    case 'property':
    case 'building': {
      const before = candidate.propertyBefore;
      if (!before) {
        throw new LedgerError('CANNOT_UNDO', 'Property details missing for this change.');
      }
      if (candidate.amount > 0) {
        if (candidate.toId === 'BANK') {
          assertBankHasFunds(room, candidate.amount);
          nextBankBalance -= candidate.amount;
        } else {
          const payee = requireActivePlayer(players, candidate.toId, 'Player');
          assertWithinNegativeLimit(payee, payee.balance - candidate.amount, room.meta.negativeLimit);
          nextPlayers[payee.id] = { ...payee, balance: payee.balance - candidate.amount };
        }
        if (candidate.fromId === 'BANK') {
          nextBankBalance += candidate.amount;
        } else {
          const payer = requireActivePlayer(players, candidate.fromId, 'Player');
          nextPlayers[payer.id] = { ...payer, balance: payer.balance + candidate.amount };
        }
      }
      nextProperties = { ...room.properties, [before.id]: before };
      break;
    }

    default:
      throw new LedgerError('CANNOT_UNDO', 'This transaction type cannot be reversed.');
  }

  return { nextBankBalance, nextPlayers, nextMortgages, nextProperties };
}

/**
 * Reverse the latest non-undone financial transaction (Banker only).
 */
export function undoLastTransaction(room: RoomState, input: { actorId: string }): RoomState {
  requireActiveGame(room);
  requireBanker(room, input.actorId);
  const transactions = getTransactionsMap(room);

  const latest = getLatestNonUndoTransaction(room);
  if (!latest) {
    throw new LedgerError('NOTHING_TO_UNDO', 'There are no transactions left to undo.');
  }
  if (latest.type === 'bankrupt' || latest.type === 'remove') {
    throw new LedgerError('CANNOT_UNDO', 'Cannot undo past a player bankruptcy or removal.');
  }

  const candidate = getLatestUndoableTransaction(room);
  if (!candidate) {
    throw new LedgerError('NOTHING_TO_UNDO', 'There are no transactions left to undo.');
  }

  const now = nextTimestamp(room);
  const { nextBankBalance, nextPlayers, nextMortgages, nextProperties } =
    reverseTransactionEffects(room, candidate, now, { removeCreatedMortgage: false });

  const undoTx = createTransactionRecord({
    type: 'undo',
    fromId: candidate.toId,
    toId: candidate.fromId,
    amount: candidate.amount,
    actorId: input.actorId,
    createdAt: now,
    note: candidate.note ? `Undo: ${candidate.note}` : `Undo ${candidate.type}`,
    reversesTxId: candidate.id,
  });

  return {
    ...room,
    meta: {
      ...room.meta,
      bankBalance: nextBankBalance,
    },
    players: nextPlayers,
    mortgages: nextMortgages,
    ...(nextProperties !== undefined ? { properties: nextProperties } : {}),
    transactions: {
      ...transactions,
      [candidate.id]: {
        ...candidate,
        undone: true,
      },
      [undoTx.id]: undoTx,
    },
  };
}

/**
 * Delete any past transaction by ID, reversing its cash/mortgage/property effects cleanly (Banker only).
 */
export function deleteTransaction(
  room: RoomState,
  input: { txId: string; actorId: string }
): RoomState {
  requireActiveGame(room);
  requireBanker(room, input.actorId);

  const transactions = getTransactionsMap(room);
  const candidate = transactions[input.txId];
  if (!candidate) {
    throw new LedgerError('TX_NOT_FOUND', 'Transaction was not found.');
  }
  if (!isTransactionDeletable(candidate)) {
    throw new LedgerError('CANNOT_DELETE', 'This transaction cannot be deleted.');
  }

  if ((candidate.type === 'property' || candidate.type === 'building') && candidate.propertyId) {
    const hasLaterDependency = Object.values(transactions).some(
      (tx) =>
        !tx.undone &&
        tx.id !== candidate.id &&
        tx.propertyId === candidate.propertyId &&
        (tx.type === 'property' ||
          tx.type === 'building' ||
          tx.type === 'mortgage' ||
          tx.type === 'unmortgage') &&
        tx.createdAt > candidate.createdAt
    );
    if (hasLaterDependency) {
      throw new LedgerError(
        'DEPENDENT_TRANSACTION',
        'Delete newer property or mortgage changes on this property first.'
      );
    }
  }

  const now = nextTimestamp(room);
  const { nextBankBalance, nextPlayers, nextMortgages, nextProperties } =
    reverseTransactionEffects(room, candidate, now, { removeCreatedMortgage: true });

  const nextTransactions = { ...transactions };
  delete nextTransactions[candidate.id];

  return {
    ...room,
    meta: {
      ...room.meta,
      bankBalance: nextBankBalance,
    },
    players: nextPlayers,
    mortgages: nextMortgages,
    ...(nextProperties !== undefined ? { properties: nextProperties } : {}),
    transactions: nextTransactions,
  };
}

/**
 * Edit an existing cash transaction's amount, participants, or note and adjust balances by net delta (Banker only).
 */
export function editTransaction(
  room: RoomState,
  input: {
    txId: string;
    actorId: string;
    amount: number;
    fromId?: string;
    toId?: string;
    note?: string;
  }
): RoomState {
  requireActiveGame(room);
  requireBanker(room, input.actorId);

  const players = getPlayersMap(room);
  const transactions = getTransactionsMap(room);
  const candidate = transactions[input.txId];
  if (!candidate) {
    throw new LedgerError('TX_NOT_FOUND', 'Transaction was not found.');
  }
  if (!isTransactionEditable(candidate)) {
    throw new LedgerError('CANNOT_EDIT', 'This transaction cannot be edited.');
  }

  const nextAmount = assertPositiveInteger(input.amount, 'INVALID_AMOUNT', 'Transaction amount');
  let nextFromId = candidate.fromId;
  let nextToId = candidate.toId;

  if (candidate.type === 'transfer') {
    nextFromId = input.fromId ?? candidate.fromId;
    nextToId = input.toId ?? candidate.toId;
    if (nextFromId === 'BANK') {
      throw new LedgerError('INVALID_PARTICIPANT', 'Player transfer sender cannot be Bank.');
    }
    if (nextFromId === nextToId) {
      throw new LedgerError('SELF_PAY', 'Sender and recipient cannot be the same.');
    }
    requireActivePlayer(players, nextFromId, 'Sender');
    if (nextToId !== 'BANK') {
      requireActivePlayer(players, nextToId, 'Recipient');
    }
  } else if (candidate.type === 'bank_pay' || candidate.type === 'pass_start') {
    nextFromId = 'BANK';
    nextToId = input.toId ?? candidate.toId;
    if (nextToId === 'BANK') {
      throw new LedgerError('INVALID_BANK_PAYOUT', 'Bank payout recipient cannot be Bank.');
    }
    requireActivePlayer(players, nextToId, 'Recipient');
  } else if (candidate.type === 'jail') {
    nextFromId = input.fromId ?? candidate.fromId;
    nextToId = 'BANK';
    if (nextFromId === 'BANK') {
      throw new LedgerError('INVALID_PARTICIPANT', 'Jail fine payer cannot be Bank.');
    }
    requireActivePlayer(players, nextFromId, 'Payer');
  }

  // Ensure original non-Bank participants are still active before changing balances
  if (candidate.fromId !== 'BANK') {
    requireActivePlayer(players, candidate.fromId, 'Original sender');
  }
  if (candidate.toId !== 'BANK') {
    requireActivePlayer(players, candidate.toId, 'Original recipient');
  }

  let bankDelta = 0;
  const playerDeltas = new Map<string, number>();
  const addDelta = (id: string, delta: number) => {
    if (id === 'BANK') {
      bankDelta += delta;
      return;
    }
    playerDeltas.set(id, (playerDeltas.get(id) ?? 0) + delta);
  };

  // Reverse old cash movement, then apply new cash movement as atomic net deltas
  addDelta(candidate.fromId, candidate.amount);
  addDelta(candidate.toId, -candidate.amount);
  addDelta(nextFromId, -nextAmount);
  addDelta(nextToId, nextAmount);

  const nextBankBalance = room.meta.bankBalance + bankDelta;
  if (nextBankBalance < 0) {
    throw new LedgerError(
      'BANK_INSUFFICIENT_FUNDS',
      'Bank does not have enough balance for this edited amount.'
    );
  }

  const nextPlayers: Record<string, Player> = { ...players };
  for (const [pid, delta] of playerDeltas.entries()) {
    if (delta === 0) {
      continue;
    }
    const player = requireActivePlayer(players, pid, 'Player');
    const updatedBalance = player.balance + delta;
    assertWithinNegativeLimit(player, updatedBalance, room.meta.negativeLimit);
    nextPlayers[pid] = {
      ...player,
      balance: updatedBalance,
    };
  }

  const trimmedNote = input.note?.trim();
  const { note: _removedNote, propertyId: oldPropertyId, ...txBase } = candidate;
  const nextTx: Transaction = {
    ...txBase,
    fromId: nextFromId,
    toId: nextToId,
    amount: nextAmount,
  };
  if (trimmedNote) {
    nextTx.note = trimmedNote;
  }
  if (oldPropertyId && room.properties?.[oldPropertyId]?.ownerId === nextToId) {
    nextTx.propertyId = oldPropertyId;
  }

  return {
    ...room,
    meta: {
      ...room.meta,
      bankBalance: nextBankBalance,
    },
    players: nextPlayers,
    transactions: {
      ...transactions,
      [candidate.id]: nextTx,
    },
  };
}

export interface EndGameAssetInput {
  properties: number;
  buildings: number;
}

/**
 * Banker ends the active game, locking the ledger and optionally saving final property & building values.
 */
export function endGame(
  room: RoomState,
  input: { actorId: string; assetValues?: Record<string, EndGameAssetInput> }
): RoomState {
  requireActiveGame(room);
  requireBanker(room, input.actorId);

  const players = getPlayersMap(room);
  const now = nextTimestamp(room);
  const includeAssetValues = Boolean(room.meta.includeAssetValues);
  const nextPlayers: Record<string, Player> = { ...players };

  if (includeAssetValues) {
    for (const [pid, player] of Object.entries(players)) {
      if (player.status !== 'active') {
        continue;
      }
      const entry = input.assetValues?.[pid];
      const properties = assertNonNegativeInteger(
        entry?.properties ?? 0,
        'INVALID_ASSET_VALUE',
        `${player.name} properties value`
      );
      const buildings = assertNonNegativeInteger(
        entry?.buildings ?? 0,
        'INVALID_ASSET_VALUE',
        `${player.name} houses/hotels value`
      );
      nextPlayers[pid] = {
        ...player,
        finalPropertyValue: properties,
        finalBuildingValue: buildings,
      };
    }
  }

  const endTx = createTransactionRecord({
    type: 'end_game',
    fromId: input.actorId,
    toId: 'BANK',
    amount: 0,
    actorId: input.actorId,
    createdAt: now,
    note: includeAssetValues ? 'Final property & building values recorded' : undefined,
  });

  return {
    ...room,
    meta: {
      ...room.meta,
      status: 'ended',
      endedAt: now,
    },
    players: nextPlayers,
    transactions: {
      ...getTransactionsMap(room),
      [endTx.id]: endTx,
    },
  };
}

/**
 * Banker reopens an ended game so play can resume or final asset counts can be corrected.
 */
export function reopenGame(room: RoomState, input: { actorId: string }): RoomState {
  assertRoomNotExpired(room);
  if (room.meta.status !== 'ended') {
    throw new LedgerError('GAME_NOT_ENDED', 'Only an ended game can be reopened.');
  }
  requireBanker(room, input.actorId);

  const now = nextTimestamp(room);
  const { endedAt: _endedAt, ...restMeta } = room.meta;
  const reopenTx = createTransactionRecord({
    type: 'reopen_game',
    fromId: input.actorId,
    toId: 'BANK',
    amount: 0,
    actorId: input.actorId,
    createdAt: now,
  });

  return {
    ...room,
    meta: {
      ...restMeta,
      status: 'active',
    },
    transactions: {
      ...getTransactionsMap(room),
      [reopenTx.id]: reopenTx,
    },
  };
}
