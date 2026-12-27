import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BadgeCheck,
  Banknote,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Flag,
  History,
  Home,
  KeyRound,
  MapPinned,
  Landmark,
  Lock,
  PartyPopper,
  Pencil,
  RotateCcw,
  Trash2,
  Trophy,
  UserMinus,
} from 'lucide-react';
import {
  deleteTransaction,
  editTransaction,
  getEffectiveRoomStatus,
  isTransactionDeletable,
  isTransactionEditable,
} from '../lib/ledger';
import { buildingProgressNote, noteWithProperty, propertyChangeTitle } from '../lib/propertyCatalog';
import type { Player, Property, RoomState, Transaction } from '../types/game';
import { getPlayerColorStyle } from '../lib/colors';
import { formatCurrency } from '../lib/format';
import { runRoomMutation } from '../lib/roomStore';
import { propertyTint } from './propertyTint';
import { StatsPanels } from './StatsPanels';
import './LedgerViews.css';

interface EditTxFormState {
  fromId: string;
  toId: string;
  amount: string;
  note: string;
}

export interface HistoryViewProps {
  room: RoomState;
  playerId: string;
}

function getParticipantName(players: Record<string, Player>, id: string): string {
  if (id === 'BANK') {
    return 'Bank';
  }
  return players[id]?.name ?? 'Player';
}

function formatShortTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

interface DescribedTransaction {
  title: string;
  detail: string | null;
  property?: Property;
}

function resolveLinkedProperty(
  tx: Transaction,
  room: Pick<RoomState, 'properties' | 'mortgages'>
): Property | undefined {
  const propId =
    tx.propertyId ?? (tx.mortgageId ? room.mortgages?.[tx.mortgageId]?.propertyId : undefined);
  return propId ? room.properties?.[propId] : undefined;
}

function describeCoreAction(
  tx: Transaction,
  players: Record<string, Player>,
  room: Pick<RoomState, 'properties' | 'mortgages'>
): DescribedTransaction {
  const fromName = getParticipantName(players, tx.fromId);
  const toName = getParticipantName(players, tx.toId);
  const note = tx.note?.trim() || null;
  const property = resolveLinkedProperty(tx, room);

  switch (tx.type) {
    case 'transfer':
      return {
        title: `${fromName} paid ${toName}`,
        detail: property ? note : noteWithProperty(room, tx),
        property,
      };
    case 'bank_pay':
      return {
        title: `Bank paid ${toName}`,
        detail: note,
      };
    case 'pass_start':
      return {
        title: `Bank paid ${toName} · Pass Start`,
        detail: note,
      };
    case 'mortgage':
      return {
        title: property
          ? `Bank mortgaged to ${toName}`
          : `Bank mortgaged ${note ?? 'property'} to ${toName}`,
        detail: null,
        property,
      };
    case 'unmortgage':
      return {
        title: property ? `${fromName} cleared mortgage` : `${fromName} cleared ${note ?? 'mortgage'}`,
        detail: null,
        property,
      };
    case 'club':
      return {
        title: `${fromName} paid Club`,
        detail: note,
      };
    case 'rest_house':
      return {
        title: `${toName} collected Rest House`,
        detail: note,
      };
    case 'jail':
      return {
        title: `${fromName} paid Jail fine to Bank`,
        detail: null,
      };
    case 'bankrupt':
      return {
        title: `Banker marked ${fromName} bankrupt`,
        detail: null,
      };
    case 'remove':
      return {
        title: `Banker removed ${fromName}`,
        detail: null,
      };
    case 'end_game':
      return {
        title: `${fromName} ended the game`,
        detail: note,
      };
    case 'reopen_game':
      return {
        title: `${fromName} reopened the game`,
        detail: null,
      };
    case 'property':
      return {
        title: propertyChangeTitle(tx, fromName, toName),
        detail: property ? null : note,
        property,
      };
    case 'building':
      return {
        title: propertyChangeTitle(tx, fromName, toName),
        detail: property ? buildingProgressNote(tx) : note,
        property,
      };
    case 'undo':
    default:
      return {
        title: 'Undid last move',
        detail: note,
      };
  }
}

function describeTransaction(
  tx: Transaction,
  players: Record<string, Player>,
  transactions: Record<string, Transaction>,
  room: Pick<RoomState, 'properties' | 'mortgages'>
): DescribedTransaction {
  if (tx.type === 'undo') {
    const reversed = tx.reversesTxId != null ? transactions[tx.reversesTxId] : undefined;
    if (reversed) {
      const reversedDesc = describeCoreAction(reversed, players, room);
      return {
        title: 'Undid last move',
        detail: reversedDesc.detail
          ? `${reversedDesc.title} · ${reversedDesc.detail}`
          : reversedDesc.title,
        property: reversedDesc.property,
      };
    }
    return {
      title: 'Undid last move',
      detail: tx.note?.trim() || null,
    };
  }
  return describeCoreAction(tx, players, room);
}

function renderTransactionIcon(tx: Transaction, viewerId: string) {
  switch (tx.type) {
    case 'pass_start':
      return (
        <span className="history-icon history-icon--in" aria-hidden="true">
          <Flag size={18} />
        </span>
      );
    case 'bank_pay':
      return (
        <span className="history-icon history-icon--in" aria-hidden="true">
          <Banknote size={18} />
        </span>
      );
    case 'mortgage':
      return (
        <span className="history-icon history-icon--accent" aria-hidden="true">
          <KeyRound size={18} />
        </span>
      );
    case 'unmortgage':
      return (
        <span className="history-icon history-icon--in" aria-hidden="true">
          <BadgeCheck size={18} />
        </span>
      );
    case 'club':
      return (
        <span
          className={
            tx.splits?.[viewerId] && tx.splits[viewerId] > 0
              ? 'history-icon history-icon--in'
              : 'history-icon history-icon--out'
          }
          aria-hidden="true"
        >
          <PartyPopper size={18} />
        </span>
      );
    case 'rest_house':
      return (
        <span
          className={
            tx.splits?.[viewerId] && tx.splits[viewerId] < 0
              ? 'history-icon history-icon--out'
              : 'history-icon history-icon--in'
          }
          aria-hidden="true"
        >
          <Home size={18} />
        </span>
      );
    case 'property':
    case 'building':
      return (
        <span className="history-icon history-icon--accent" aria-hidden="true">
          <MapPinned size={18} />
        </span>
      );
    case 'jail':
      return (
        <span className="history-icon history-icon--danger" aria-hidden="true">
          <Lock size={18} />
        </span>
      );
    case 'bankrupt':
    case 'remove':
      return (
        <span className="history-icon history-icon--danger" aria-hidden="true">
          <UserMinus size={18} />
        </span>
      );
    case 'end_game':
      return (
        <span className="history-icon history-icon--accent" aria-hidden="true">
          <Trophy size={18} />
        </span>
      );
    case 'reopen_game':
    case 'undo':
      return (
        <span className="history-icon" aria-hidden="true">
          <RotateCcw size={18} />
        </span>
      );
    case 'transfer':
    default: {
      if (tx.toId === 'BANK') {
        return (
          <span className="history-icon history-icon--out" aria-hidden="true">
            <Landmark size={18} />
          </span>
        );
      }
      if (tx.toId === viewerId) {
        return (
          <span className="history-icon history-icon--in" aria-hidden="true">
            <ArrowDownLeft size={18} />
          </span>
        );
      }
      if (tx.fromId === viewerId) {
        return (
          <span className="history-icon history-icon--out" aria-hidden="true">
            <ArrowUpRight size={18} />
          </span>
        );
      }
      return (
        <span className="history-icon" aria-hidden="true">
          <ArrowLeftRight size={18} />
        </span>
      );
    }
  }
}

export function HistoryView({ room, playerId }: HistoryViewProps) {
  const [statsOpen, setStatsOpen] = useState(false);
  const [editingTxId, setEditingTxId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditTxFormState | null>(null);
  const [deletingTxId, setDeletingTxId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<{ txId: string; message: string } | null>(null);

  const players = room.players ?? {};
  const transactions = room.transactions ?? {};
  const me = players[playerId] ?? null;
  const effectiveStatus = getEffectiveRoomStatus(room);
  const isBanker = Boolean(me && me.status === 'active' && playerId === room.meta.bankerId);
  const canManageHistory = Boolean(isBanker && effectiveStatus === 'active');

  const activePlayers = useMemo(
    () =>
      Object.values(players)
        .filter((player) => player.status === 'active')
        .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id)),
    [players]
  );

  function openEditRow(tx: Transaction) {
    setActionError(null);
    setDeletingTxId(null);
    setEditingTxId(tx.id);
    setEditForm({
      fromId: tx.fromId,
      toId: tx.toId,
      amount: String(tx.amount),
      note: tx.note ?? '',
    });
  }

  function closeRowPanels() {
    setEditingTxId(null);
    setEditForm(null);
    setDeletingTxId(null);
    setActionError(null);
  }

  async function handleSaveEdit(tx: Transaction) {
    if (!editForm || actionBusy || !canManageHistory) {
      return;
    }
    const trimmedAmount = editForm.amount.trim();
    if (!/^\d+$/.test(trimmedAmount)) {
      setActionError({ txId: tx.id, message: 'Amount must be a whole number greater than 0.' });
      return;
    }
    const amount = Number(trimmedAmount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setActionError({ txId: tx.id, message: 'Amount must be greater than 0.' });
      return;
    }

    setActionBusy(true);
    setActionError(null);
    const result = await runRoomMutation(room.meta.code, (latestRoom) =>
      editTransaction(latestRoom, {
        txId: tx.id,
        actorId: playerId,
        amount,
        fromId: editForm.fromId,
        toId: editForm.toId,
        note: editForm.note,
      })
    );
    setActionBusy(false);

    if (!result.ok) {
      setActionError({ txId: tx.id, message: result.error });
      return;
    }
    closeRowPanels();
  }

  async function handleConfirmDelete(txId: string) {
    if (actionBusy || !canManageHistory) {
      return;
    }
    setActionBusy(true);
    setActionError(null);
    const result = await runRoomMutation(room.meta.code, (latestRoom) =>
      deleteTransaction(latestRoom, { txId, actorId: playerId })
    );
    setActionBusy(false);

    if (!result.ok) {
      setActionError({ txId, message: result.error });
      return;
    }
    closeRowPanels();
  }

  const sortedTransactions = useMemo(
    () =>
      Object.values(transactions).sort(
        (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id)
      ),
    [transactions]
  );

  const { currencySymbol, currencyLocale, startingCash } = room.meta;
  const isEnded = effectiveStatus === 'ended';
  const netFromStart = me ? me.balance - startingCash : 0;
  const netFormatted = `${netFromStart > 0 ? '+' : ''}${formatCurrency(netFromStart, currencySymbol, currencyLocale)}`;
  const showBankerSection = isBanker || isEnded || !me;

  return (
    <div className="stack-md">
      <section className="panel stats-section" aria-label="Statistics">
        <button
          type="button"
          className="stats-toggle-btn"
          aria-expanded={statsOpen}
          onClick={() => setStatsOpen((prev) => !prev)}
        >
          <span className="stats-toggle-title">
            <BarChart3 size={18} aria-hidden="true" />
            <span>
              {!me
                ? 'Table economy'
                : showBankerSection
                  ? 'Your stats & Bank economy'
                  : 'Your stats'}
            </span>
          </span>
          <span className="stats-toggle-aside">
            {me && (
              <span
                className={
                  netFromStart > 0
                    ? 'pill pill-accent tabular-nums'
                    : netFromStart < 0
                      ? 'pill pill-danger tabular-nums'
                      : 'pill tabular-nums'
                }
              >
                Net {netFormatted}
              </span>
            )}
            {statsOpen ? (
              <ChevronUp size={18} aria-hidden="true" />
            ) : (
              <ChevronDown size={18} aria-hidden="true" />
            )}
          </span>
        </button>

        {statsOpen && (
          <div className="stats-body">
            <StatsPanels
              room={room}
              targetPlayerId={playerId}
              viewerId={playerId}
              showPersonalStats={Boolean(me)}
              showBankerEconomy={showBankerSection}
            />
          </div>
        )}
      </section>

      <section className="panel stack-md" aria-label="Transaction history">
        <div className="row-between">
          <div className="row">
            <History size={20} aria-hidden="true" />
            <h2>History</h2>
          </div>
          <span className="pill tabular-nums">{sortedTransactions.length}</span>
        </div>

        {sortedTransactions.length === 0 ? (
          <div className="ledger-empty">
            <p className="text-sm">No transactions yet.</p>
            <p className="text-xs text-muted">
              Player payments, Pass Start credits, and mortgages will appear here live.
            </p>
          </div>
        ) : (
          <ul className="ledger-list">
            {sortedTransactions.map((tx) => {
              const { title, detail, property } = describeTransaction(tx, players, transactions, room);
              const splitDelta = tx.splits?.[playerId];
              const showAmount = tx.type !== 'bankrupt' && tx.type !== 'remove' && tx.amount > 0;
              const isIncomingForMe =
                !tx.undone &&
                tx.type !== 'undo' &&
                ((splitDelta !== undefined && splitDelta > 0) ||
                  (splitDelta === undefined && tx.toId === playerId && tx.fromId !== playerId));
              const isOutgoingForMe =
                !tx.undone &&
                tx.type !== 'undo' &&
                ((splitDelta !== undefined && splitDelta < 0) ||
                  (splitDelta === undefined && tx.fromId === playerId && tx.toId !== playerId));
              const displayMagnitude =
                splitDelta !== undefined && !tx.undone ? Math.abs(splitDelta) : tx.amount;
              const formattedAmount = showAmount
                ? formatCurrency(displayMagnitude, currencySymbol, currencyLocale)
                : null;
              const signedAmount = formattedAmount
                ? isIncomingForMe
                  ? `+${formattedAmount}`
                  : isOutgoingForMe
                    ? `-${formattedAmount}`
                    : formattedAmount
                : null;
              const actorPlayer =
                players[tx.fromId] ?? players[tx.toId] ?? players[tx.actorId];
              const rowStyle = actorPlayer?.color
                ? getPlayerColorStyle(actorPlayer.color)
                : undefined;

              const showEdit = canManageHistory && isTransactionEditable(tx);
              const showDelete = canManageHistory && isTransactionDeletable(tx);
              const isEditingThis = editingTxId === tx.id && editForm !== null;
              const isDeletingThis = deletingTxId === tx.id;
              const rowError = actionError && actionError.txId === tx.id ? actionError.message : null;
              const canEditFrom = tx.type === 'transfer' || tx.type === 'jail';
              const canEditTo =
                tx.type === 'transfer' || tx.type === 'bank_pay' || tx.type === 'pass_start';

              return (
                <li
                  key={tx.id}
                  style={rowStyle}
                  className={[
                    'history-row',
                    tx.undone ? 'history-row--undone' : '',
                    rowStyle ? 'history-row--colored' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <div className="history-row-main">
                    {renderTransactionIcon(tx, playerId)}

                    <div className="history-body">
                      <span
                        className={tx.undone ? 'history-title history-title--undone' : 'history-title'}
                      >
                        {title}
                      </span>
                      <div className="history-meta">
                        <time className="tabular-nums">{formatShortTime(tx.createdAt)}</time>
                        {property && (
                          <span
                            style={propertyTint(property.color).style}
                            className={
                              property.color && property.color !== 'white'
                                ? 'history-prop-pill history-prop-pill--colored'
                                : 'history-prop-pill'
                            }
                          >
                            {property.name}
                          </span>
                        )}
                        {detail && <span className="history-note">· {detail}</span>}
                        {tx.undone && <span className="pill">Undone</span>}
                      </div>
                    </div>

                    {(signedAmount || showEdit || showDelete) && (
                      <div className="history-aside">
                        {signedAmount && (
                          <span
                            className={[
                              'history-amount',
                              'tabular-nums',
                              tx.undone
                                ? 'history-amount--undone'
                                : isIncomingForMe
                                  ? 'history-amount--in'
                                  : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                          >
                            {signedAmount}
                          </span>
                        )}
                        {(showEdit || showDelete) && (
                          <div className="history-actions">
                            {showEdit && (
                              <button
                                type="button"
                                className="history-action-btn"
                                aria-label={`Edit transaction ${title}`}
                                title="Edit"
                                disabled={actionBusy}
                                onClick={() =>
                                  isEditingThis ? closeRowPanels() : openEditRow(tx)
                                }
                              >
                                <Pencil size={14} aria-hidden="true" />
                              </button>
                            )}
                            {showDelete && (
                              <button
                                type="button"
                                className="history-action-btn history-action-btn--danger"
                                aria-label={`Delete transaction ${title}`}
                                title="Delete"
                                disabled={actionBusy}
                                onClick={() => {
                                  setActionError(null);
                                  setEditingTxId(null);
                                  setEditForm(null);
                                  setDeletingTxId((prev) => (prev === tx.id ? null : tx.id));
                                }}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {isEditingThis && editForm && (
                    <form
                      className="history-inline-editor"
                      aria-label="Edit transaction"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void handleSaveEdit(tx);
                      }}
                    >
                      <div className="history-edit-grid">
                        {canEditFrom && (
                          <div className="field">
                            <label className="field-label" htmlFor={`edit-from-${tx.id}`}>
                              From
                            </label>
                            <select
                              id={`edit-from-${tx.id}`}
                              className="select"
                              value={editForm.fromId}
                              disabled={actionBusy}
                              onChange={(event) => {
                                setActionError(null);
                                setEditForm({ ...editForm, fromId: event.target.value });
                              }}
                            >
                              {activePlayers.map((player) => (
                                <option key={player.id} value={player.id}>
                                  {player.id === playerId ? `${player.name} (You)` : player.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        {canEditTo && (
                          <div className="field">
                            <label className="field-label" htmlFor={`edit-to-${tx.id}`}>
                              To
                            </label>
                            <select
                              id={`edit-to-${tx.id}`}
                              className="select"
                              value={editForm.toId}
                              disabled={actionBusy}
                              onChange={(event) => {
                                setActionError(null);
                                setEditForm({ ...editForm, toId: event.target.value });
                              }}
                            >
                              {tx.type === 'transfer' && <option value="BANK">Bank</option>}
                              {activePlayers.map((player) => (
                                <option key={player.id} value={player.id}>
                                  {player.id === playerId ? `${player.name} (You)` : player.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="field">
                          <label className="field-label" htmlFor={`edit-amount-${tx.id}`}>
                            Amount
                          </label>
                          <input
                            id={`edit-amount-${tx.id}`}
                            type="number"
                            inputMode="numeric"
                            min={1}
                            step={1}
                            className="input tabular-nums"
                            value={editForm.amount}
                            disabled={actionBusy}
                            onChange={(event) => {
                              setActionError(null);
                              setEditForm({ ...editForm, amount: event.target.value });
                            }}
                          />
                        </div>

                        <div className="field">
                          <label className="field-label" htmlFor={`edit-note-${tx.id}`}>
                            Note
                          </label>
                          <input
                            id={`edit-note-${tx.id}`}
                            type="text"
                            maxLength={60}
                            className="input"
                            placeholder="Optional note"
                            value={editForm.note}
                            disabled={actionBusy}
                            onChange={(event) => {
                              setActionError(null);
                              setEditForm({ ...editForm, note: event.target.value });
                            }}
                          />
                        </div>
                      </div>

                      {rowError && (
                        <div className="ledger-inline-alert" role="alert">
                          <AlertTriangle size={16} aria-hidden="true" />
                          <span>{rowError}</span>
                        </div>
                      )}

                      <div className="row-wrap">
                        <button
                          type="submit"
                          className="btn btn-primary btn-compact"
                          disabled={actionBusy}
                        >
                          {actionBusy ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-compact"
                          disabled={actionBusy}
                          onClick={closeRowPanels}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {isDeletingThis && (
                    <div className="history-inline-editor" role="region" aria-label="Confirm delete transaction">
                      <p className="text-sm">
                        Delete this move and reverse its effect on balances?
                      </p>
                      {rowError && (
                        <div className="ledger-inline-alert" role="alert">
                          <AlertTriangle size={16} aria-hidden="true" />
                          <span>{rowError}</span>
                        </div>
                      )}
                      <div className="row-wrap">
                        <button
                          type="button"
                          className="btn btn-danger btn-compact"
                          disabled={actionBusy}
                          onClick={() => handleConfirmDelete(tx.id)}
                        >
                          {actionBusy ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-compact"
                          disabled={actionBusy}
                          onClick={closeRowPanels}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
