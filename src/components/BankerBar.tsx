import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Flag,
  Landmark,
  RotateCcw,
  ShieldCheck,
  Trophy,
  UserCog,
  UserMinus,
} from 'lucide-react';
import type { Player, RoomState, Transaction } from '../types/game';
import {
  applyPayment,
  endGame,
  getLatestUndoableTransaction,
  markPlayerExit,
  reassignBanker,
  renamePlayer,
  undoLastTransaction,
  type EndGameAssetInput,
} from '../lib/ledger';
import { formatCurrency } from '../lib/format';
import { assetPrefill, noteWithProperty, propertyChangeTitle } from '../lib/propertyCatalog';
import { runRoomMutation } from '../lib/roomStore';
import './TableView.css';

export interface BankerBarProps {
  room: RoomState;
  me: Player;
  onOpenBankPay: () => void;
  onOpenMortgages: () => void;
  onError?: (message: string) => void;
}

type BusyAction = 'pass_start' | 'undo' | 'reassign' | 'rename' | 'exit' | 'claim' | 'end_game' | null;

interface AssetFieldValues {
  properties: string;
  buildings: string;
}

function parseWholeOrEmpty(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 0;
  }
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

interface PendingExitConfirm {
  playerId: string;
  status: 'bankrupt' | 'removed';
}

function getParticipantLabel(players: Record<string, Player>, id: string): string {
  if (id === 'BANK') {
    return 'Bank';
  }
  return players[id]?.name ?? 'Player';
}

function formatUndoSummary(tx: Transaction, room: RoomState): string {
  const players = room.players ?? {};
  const amount = formatCurrency(tx.amount, room.meta.currencySymbol, room.meta.currencyLocale);
  const fromName = getParticipantLabel(players, tx.fromId);
  const toName = getParticipantLabel(players, tx.toId);

  const note = noteWithProperty(room, tx);

  switch (tx.type) {
    case 'pass_start':
      return `Pass Start → ${toName} · ${amount}`;
    case 'bank_pay':
      return tx.note ? `Bank → ${toName} · ${amount} (${tx.note})` : `Bank → ${toName} · ${amount}`;
    case 'mortgage':
      return `Mortgage → ${toName} · ${amount}${tx.note ? ` (${tx.note})` : ''}`;
    case 'unmortgage':
      return `Unmortgage · ${fromName} · ${amount}${tx.note ? ` (${tx.note})` : ''}`;
    case 'club':
      return `Club · ${fromName} paid ${amount}`;
    case 'rest_house':
      return `Rest House · ${toName} collected ${amount}`;
    case 'jail':
      return `Jail fine · ${fromName} → Bank · ${amount}`;
    case 'property':
    case 'building':
      return `${propertyChangeTitle(tx, fromName, toName)} · ${tx.note ?? ''}${tx.amount > 0 ? ` · ${amount}` : ''}`;
    case 'transfer':
    default:
      return note
        ? `${fromName} → ${toName} · ${amount} (${note})`
        : `${fromName} → ${toName} · ${amount}`;
  }
}

export function BankerBar({
  room,
  me,
  onOpenBankPay,
  onOpenMortgages,
  onError,
}: BankerBarProps) {
  const [passStartTargetId, setPassStartTargetId] = useState<string>(me.id);
  const [reassignTargetId, setReassignTargetId] = useState<string>('');
  const [manageTargetId, setManageTargetId] = useState<string>('');
  const [renameInput, setRenameInput] = useState<string>('');
  const [manageOpen, setManageOpen] = useState<boolean>(false);
  const [endGameOpen, setEndGameOpen] = useState<boolean>(false);
  const [assetInputs, setAssetInputs] = useState<Record<string, AssetFieldValues>>({});
  const [pendingExit, setPendingExit] = useState<PendingExitConfirm | null>(null);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);

  const isBanker = me.id === room.meta.bankerId && me.status === 'active';
  const currentBanker = room.players[room.meta.bankerId];
  const needsEmergencyClaim =
    !isBanker &&
    me.status === 'active' &&
    (!currentBanker || currentBanker.status !== 'active');

  const activePlayers = useMemo(
    () =>
      Object.values(room.players ?? {})
        .filter((player) => player.status === 'active')
        .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id)),
    [room.players]
  );

  const latestUndoableTx = useMemo(() => getLatestUndoableTransaction(room), [room]);

  useEffect(() => {
    if (activePlayers.length === 0) {
      return;
    }
    if (!activePlayers.some((player) => player.id === passStartTargetId)) {
      setPassStartTargetId(activePlayers[0].id);
    }

    const nonBankerPlayers = activePlayers.filter((player) => player.id !== room.meta.bankerId);
    if (!activePlayers.some((player) => player.id === reassignTargetId)) {
      setReassignTargetId(nonBankerPlayers[0]?.id ?? activePlayers[0].id);
    }
    const otherPlayers = activePlayers.filter((player) => player.id !== me.id);
    if (!activePlayers.some((player) => player.id === manageTargetId)) {
      setManageTargetId(otherPlayers[0]?.id ?? activePlayers[0].id);
    }
  }, [activePlayers, manageTargetId, me.id, passStartTargetId, reassignTargetId, room.meta.bankerId]);

  useEffect(() => {
    if (pendingExit && pendingExit.playerId !== manageTargetId) {
      setPendingExit(null);
    }
  }, [manageTargetId, pendingExit]);

  useEffect(() => {
    const selected = activePlayers.find((p) => p.id === manageTargetId);
    setRenameInput(selected ? selected.name : '');
  }, [manageTargetId, manageOpen]);

  function reportError(message: string) {
    setError(message);
    onError?.(message);
  }

  async function runBankerMutation(
    action: Exclude<BusyAction, null>,
    mutator: (latestRoom: RoomState) => RoomState
  ) {
    if (busyAction !== null) {
      return;
    }
    setBusyAction(action);
    setError(null);

    const result = await runRoomMutation(room.meta.code, mutator);
    setBusyAction(null);

    if (!result.ok) {
      reportError(result.error);
      return;
    }

    if (action === 'exit') {
      setPendingExit(null);
    } else if (action === 'end_game') {
      setEndGameOpen(false);
    }
  }

  function handleToggleEndGame() {
    setError(null);
    if (!endGameOpen) {
      const nextInputs: Record<string, AssetFieldValues> = {};
      for (const player of activePlayers) {
        const tracked = room.meta.trackProperties ? assetPrefill(room, player.id) : null;
        nextInputs[player.id] = {
          properties: String(tracked?.properties ?? player.finalPropertyValue ?? 0),
          buildings: String(tracked?.buildings ?? player.finalBuildingValue ?? 0),
        };
      }
      setAssetInputs(nextInputs);
    }
    setEndGameOpen((prev) => !prev);
  }

  function handleConfirmEndGame() {
    let assetValues: Record<string, EndGameAssetInput> | undefined;
    if (room.meta.includeAssetValues) {
      assetValues = {};
      for (const player of activePlayers) {
        const raw = assetInputs[player.id] ?? { properties: '0', buildings: '0' };
        const properties = parseWholeOrEmpty(raw.properties);
        const buildings = parseWholeOrEmpty(raw.buildings);
        if (properties === null || buildings === null) {
          reportError(
            `${player.name}'s property and house/hotel values must be whole numbers of 0 or more.`
          );
          return;
        }
        assetValues[player.id] = { properties, buildings };
      }
    }
    void runBankerMutation('end_game', (latestRoom) =>
      endGame(latestRoom, { actorId: me.id, assetValues })
    );
  }

  if (!isBanker && !needsEmergencyClaim) {
    return null;
  }

  function renderReassignBankerControl(showLabel = true) {
    return (
      <div className="stack-xs">
        {showLabel && (
          <label className="field-label" htmlFor="banker-reassign-select">
            Reassign Banker
          </label>
        )}
        <div className="banker-action-row">
          <select
            id="banker-reassign-select"
            aria-label={showLabel ? undefined : 'Reassign Banker'}
            className="select"
            value={reassignTargetId}
            onChange={(event) => {
              setError(null);
              setReassignTargetId(event.target.value);
            }}
            disabled={busyAction !== null || activePlayers.length <= 1}
          >
            {activePlayers.map((player) => (
              <option key={player.id} value={player.id}>
                {player.id === room.meta.bankerId
                  ? `${player.name} (Current Banker)`
                  : player.id === me.id
                    ? `${player.name} (You)`
                    : player.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={
              busyAction !== null ||
              !reassignTargetId ||
              reassignTargetId === room.meta.bankerId
            }
            onClick={() =>
              runBankerMutation('reassign', (latestRoom) =>
                reassignBanker(latestRoom, {
                  newBankerId: reassignTargetId,
                  actorId: me.id,
                })
              )
            }
          >
            {busyAction === 'reassign' ? 'Saving...' : 'Transfer'}
          </button>
        </div>
      </div>
    );
  }

  if (!isBanker && needsEmergencyClaim) {
    return (
      <section className="panel stack-sm" aria-label="Banker recovery">
        <div className="row-between">
          <div className="row">
            <ShieldCheck size={20} aria-hidden="true" />
            <h2>Banker unassigned</h2>
          </div>
          <span className="pill pill-warning">Recovery</span>
        </div>

        <p className="text-sm text-muted">
          The current Banker is inactive. Any active player can claim or assign a new Banker to
          keep Bank payouts and undo available.
        </p>

        <div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busyAction !== null}
            onClick={() =>
              runBankerMutation('claim', (latestRoom) =>
                reassignBanker(latestRoom, {
                  newBankerId: me.id,
                  actorId: me.id,
                })
              )
            }
          >
            <ShieldCheck size={18} aria-hidden="true" />
            <span>{busyAction === 'claim' ? 'Claiming...' : 'Claim Banker'}</span>
          </button>
        </div>

        <div className="table-divider">{renderReassignBankerControl(true)}</div>

        {error && (
          <div className="table-inline-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </section>
    );
  }

  const passStartFormatted = formatCurrency(
    room.meta.passStartAmount,
    room.meta.currencySymbol,
    room.meta.currencyLocale
  );
  const insufficientForPassStart =
    room.meta.passStartAmount > 0 && room.meta.bankBalance < room.meta.passStartAmount;
  const manageTarget = activePlayers.find((player) => player.id === manageTargetId) ?? null;

  return (
    <section className="panel stack-md" aria-label="Banker controls">
      <div className="row-between">
        <div className="row">
          <Landmark size={20} aria-hidden="true" />
          <h2>Banker controls</h2>
        </div>
        <span className="pill pill-accent">Banker</span>
      </div>

      <div className="stack-xs">
        <label className="field-label" htmlFor="banker-pass-start-select">
          Pass Start credit
        </label>
        <div className="banker-action-row">
          <select
            id="banker-pass-start-select"
            className="select"
            value={passStartTargetId}
            onChange={(event) => {
              setError(null);
              setPassStartTargetId(event.target.value);
            }}
            disabled={busyAction !== null || activePlayers.length === 0}
          >
            {activePlayers.map((player) => (
              <option key={player.id} value={player.id}>
                {player.id === me.id ? `${player.name} (You)` : player.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary tabular-nums"
            disabled={
              busyAction !== null ||
              !passStartTargetId ||
              room.meta.passStartAmount <= 0 ||
              insufficientForPassStart
            }
            onClick={() =>
              runBankerMutation('pass_start', (latestRoom) =>
                applyPayment(latestRoom, {
                  type: 'pass_start',
                  fromId: 'BANK',
                  toId: passStartTargetId,
                  amount: latestRoom.meta.passStartAmount,
                  actorId: me.id,
                })
              )
            }
          >
            <Flag size={18} aria-hidden="true" />
            <span>
              {busyAction === 'pass_start' ? 'Crediting...' : `Pass Start (+${passStartFormatted})`}
            </span>
          </button>
        </div>
        {room.meta.passStartAmount <= 0 && (
          <p className="text-xs text-muted">Pass Start is disabled (set to 0 in room rules).</p>
        )}
        {insufficientForPassStart && (
          <p className="text-xs text-danger">
            Bank balance is below Pass Start amount ({passStartFormatted}).
          </p>
        )}
      </div>

      <div className="banker-quick-grid">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busyAction !== null}
          onClick={() => {
            setError(null);
            onOpenBankPay();
          }}
        >
          <Landmark size={18} aria-hidden="true" />
          <span>Bank payout</span>
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busyAction !== null}
          onClick={() => {
            setError(null);
            onOpenMortgages();
          }}
        >
          <Landmark size={18} aria-hidden="true" />
          <span>Issue mortgage</span>
        </button>
      </div>

      <div className="table-divider banker-undo-row">
        <div className="banker-undo-meta">
          <span className="text-xs text-muted">Latest transaction</span>
          <span className="banker-undo-summary tabular-nums">
            {latestUndoableTx
              ? formatUndoSummary(latestUndoableTx, room)
              : 'No transactions to undo'}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={busyAction !== null || !latestUndoableTx}
          onClick={() =>
            runBankerMutation('undo', (latestRoom) =>
              undoLastTransaction(latestRoom, { actorId: me.id })
            )
          }
        >
          <RotateCcw size={18} aria-hidden="true" />
          <span>{busyAction === 'undo' ? 'Undoing...' : 'Undo last'}</span>
        </button>
      </div>

      <div className="table-divider stack-sm">
        <button
          type="button"
          className="btn btn-ghost banker-manage-toggle"
          aria-expanded={manageOpen}
          onClick={() => {
            setManageOpen((prev) => !prev);
            setPendingExit(null);
            setError(null);
          }}
        >
          <span className="row">
            <UserCog size={18} aria-hidden="true" />
            <span>Manage players</span>
          </span>
          {manageOpen ? (
            <ChevronUp size={18} aria-hidden="true" />
          ) : (
            <ChevronDown size={18} aria-hidden="true" />
          )}
        </button>

        {manageOpen && (
          <div className="stack-md">
            {renderReassignBankerControl(true)}

            <div className="table-divider stack-sm">
              <label className="field-label" htmlFor="banker-exit-select">
                Manage player
              </label>
              <select
                id="banker-exit-select"
                className="select"
                value={manageTargetId}
                onChange={(event) => {
                  setError(null);
                  setPendingExit(null);
                  setManageTargetId(event.target.value);
                }}
                disabled={busyAction !== null || activePlayers.length === 0}
              >
                {activePlayers.map((player) => (
                  <option key={player.id} value={player.id}>
                    {player.id === me.id ? `${player.name} (You)` : player.name}
                  </option>
                ))}
              </select>

              <div className="stack-xs">
                <label className="field-label" htmlFor="banker-rename-input">
                  Rename selected player
                </label>
                <div className="banker-action-row">
                  <input
                    id="banker-rename-input"
                    type="text"
                    className="input"
                    maxLength={20}
                    value={renameInput}
                    onChange={(event) => {
                      setError(null);
                      setRenameInput(event.target.value);
                    }}
                    placeholder="New player name"
                    disabled={busyAction !== null || !manageTarget}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={
                      busyAction !== null ||
                      !manageTarget ||
                      renameInput.trim().length === 0 ||
                      renameInput.trim() === manageTarget.name
                    }
                    onClick={() =>
                      manageTarget &&
                      runBankerMutation('rename', (latestRoom) =>
                        renamePlayer(latestRoom, {
                          targetPlayerId: manageTarget.id,
                          newName: renameInput,
                          actorId: me.id,
                        })
                      )
                    }
                  >
                    {busyAction === 'rename' ? 'Saving...' : 'Save name'}
                  </button>
                </div>
              </div>

              {!pendingExit && (
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busyAction !== null || !manageTarget}
                    onClick={() => {
                      if (manageTarget) {
                        setError(null);
                        setPendingExit({ playerId: manageTarget.id, status: 'bankrupt' });
                      }
                    }}
                  >
                    <UserMinus size={18} aria-hidden="true" />
                    <span>Mark bankrupt</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busyAction !== null || !manageTarget}
                    onClick={() => {
                      if (manageTarget) {
                        setError(null);
                        setPendingExit({ playerId: manageTarget.id, status: 'removed' });
                      }
                    }}
                  >
                    <UserMinus size={18} aria-hidden="true" />
                    <span>Remove player</span>
                  </button>
                </div>
              )}

              {pendingExit && manageTarget && (
                <div className="stack-sm" role="region" aria-label="Confirm player exit">
                  <p className="text-sm">
                    {pendingExit.status === 'bankrupt'
                      ? `Mark ${manageTarget.name} bankrupt? Their balance resets to 0 and active mortgages are cleared.`
                      : `Remove ${manageTarget.name} from the room? They will not be able to reclaim this seat.`}
                  </p>
                  <div className="banker-confirm-row">
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={busyAction !== null}
                      onClick={() =>
                        runBankerMutation('exit', (latestRoom) =>
                          markPlayerExit(latestRoom, {
                            targetPlayerId: pendingExit.playerId,
                            status: pendingExit.status,
                            actorId: me.id,
                          })
                        )
                      }
                    >
                      {busyAction === 'exit'
                        ? 'Updating...'
                        : pendingExit.status === 'bankrupt'
                          ? 'Confirm Bankrupt'
                          : 'Confirm Remove'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busyAction !== null}
                      onClick={() => setPendingExit(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="table-divider stack-sm">
        {!endGameOpen ? (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busyAction !== null}
            onClick={handleToggleEndGame}
          >
            <Trophy size={18} aria-hidden="true" />
            <span>End game</span>
          </button>
        ) : (
          <div className="stack-md" role="region" aria-label="Confirm end game">
            <div className="stack-xs">
              <div className="row">
                <Trophy size={18} aria-hidden="true" />
                <h3>End game &amp; calculate winner</h3>
              </div>
              <p className="text-sm text-muted">
                {room.meta.includeAssetValues && room.meta.trackProperties
                  ? 'Values are pre-filled from tracked properties, mortgaged ones included (payoffs are subtracted separately). Check them, then confirm.'
                  : room.meta.includeAssetValues
                  ? 'Enter each player’s unmortgaged property and house/hotel values, then confirm. You can reopen the game anytime if needed.'
                  : 'Lock all balances and show final standings and stats for everyone. You can reopen the game later if needed.'}
              </p>
            </div>

            {room.meta.includeAssetValues && (
              <div className="stack-sm">
                {activePlayers.map((player) => {
                  const vals = assetInputs[player.id] ?? { properties: '0', buildings: '0' };
                  return (
                    <div key={player.id} className="endgame-asset-card stack-xs">
                      <div className="row-between">
                        <span className="player-name">{player.name}</span>
                        <span className="text-xs text-muted tabular-nums">
                          Cash:{' '}
                          {formatCurrency(
                            player.balance,
                            room.meta.currencySymbol,
                            room.meta.currencyLocale
                          )}
                        </span>
                      </div>
                      <div className="endgame-asset-grid">
                        <div className="field">
                          <label
                            className="field-label"
                            htmlFor={`endgame-prop-${player.id}`}
                          >
                            Properties value
                          </label>
                          <input
                            id={`endgame-prop-${player.id}`}
                            type="number"
                            inputMode="numeric"
                            min={0}
                            step={1}
                            className="input tabular-nums"
                            value={vals.properties}
                            onChange={(event) => {
                              setError(null);
                              const nextValue = event.target.value;
                              setAssetInputs((prev) => ({
                                ...prev,
                                [player.id]: {
                                  ...(prev[player.id] ?? { properties: '0', buildings: '0' }),
                                  properties: nextValue,
                                },
                              }));
                            }}
                            disabled={busyAction !== null}
                          />
                        </div>
                        <div className="field">
                          <label
                            className="field-label"
                            htmlFor={`endgame-bldg-${player.id}`}
                          >
                            Houses / Hotels
                          </label>
                          <input
                            id={`endgame-bldg-${player.id}`}
                            type="number"
                            inputMode="numeric"
                            min={0}
                            step={1}
                            className="input tabular-nums"
                            value={vals.buildings}
                            onChange={(event) => {
                              setError(null);
                              const nextValue = event.target.value;
                              setAssetInputs((prev) => ({
                                ...prev,
                                [player.id]: {
                                  ...(prev[player.id] ?? { properties: '0', buildings: '0' }),
                                  buildings: nextValue,
                                },
                              }));
                            }}
                            disabled={busyAction !== null}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="banker-confirm-row">
              <button
                type="button"
                className="btn btn-danger"
                disabled={busyAction !== null}
                onClick={handleConfirmEndGame}
              >
                {busyAction === 'end_game' ? 'Ending game...' : 'Confirm End Game'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busyAction !== null}
                onClick={() => {
                  setEndGameOpen(false);
                  setError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="table-inline-alert" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
    </section>
  );
}
