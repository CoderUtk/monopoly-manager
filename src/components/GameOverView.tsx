import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, RotateCcw, Share2, Trophy } from 'lucide-react';
import { getPlayerColorStyle } from '../lib/colors';
import { formatCurrency } from '../lib/format';
import { isRoomExpired, reopenGame } from '../lib/ledger';
import { runRoomMutation } from '../lib/roomStore';
import { computeFinalStandings } from '../lib/stats';
import type { RoomState } from '../types/game';
import { ShareCardSheet } from './ShareCardSheet';
import { StatsPanels } from './StatsPanels';
import './TableView.css';

export interface GameOverViewProps {
  room: RoomState;
  playerId: string;
  isSpectator?: boolean;
  onError?: (message: string) => void;
}

function formatShortTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function GameOverView({ room, playerId, isSpectator = false, onError }: GameOverViewProps) {
  const standings = useMemo(() => computeFinalStandings(room), [room]);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>(playerId);
  const [shareCardOpen, setShareCardOpen] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [reopenError, setReopenError] = useState<string | null>(null);

  useEffect(() => {
    if (!standings.some((row) => row.player.id === selectedPlayerId)) {
      setSelectedPlayerId(standings[0]?.player.id ?? playerId);
    }
  }, [playerId, selectedPlayerId, standings]);

  const expired = isRoomExpired(room);
  const me = isSpectator ? null : room.players[playerId] ?? null;
  const isBanker = Boolean(
    !expired && !isSpectator && me && me.status === 'active' && me.id === room.meta.bankerId
  );
  const { currencySymbol, currencyLocale, includeAssetValues, endedAt } = room.meta;
  const fmt = (value: number) => formatCurrency(value, currencySymbol, currencyLocale);

  const winners = standings.filter((row) => row.rank === 1 && row.player.status === 'active');
  const headlineStanding = winners[0] ?? standings[0] ?? null;
  const heroStyle =
    winners.length === 1 && winners[0].player.color
      ? getPlayerColorStyle(winners[0].player.color)
      : undefined;

  async function handleConfirmReopen() {
    if (!isBanker || reopenBusy) {
      return;
    }
    setReopenBusy(true);
    setReopenError(null);
    const result = await runRoomMutation(room.meta.code, (latestRoom) =>
      reopenGame(latestRoom, { actorId: playerId })
    );
    setReopenBusy(false);
    if (!result.ok) {
      setReopenError(result.error);
      onError?.(result.error);
      return;
    }
    setConfirmReopen(false);
  }

  return (
    <div className="stack-md">
      <section
        style={heroStyle}
        className={heroStyle ? 'panel wallet-panel--colored stack-md' : 'panel stack-md'}
        aria-label="Game over summary"
      >
        <div className="row-between">
          <div className="row-wrap">
            <Trophy size={20} aria-hidden="true" />
            <span className="pill pill-accent">
              {expired
                ? '24h limit reached'
                : `Game ended${typeof endedAt === 'number' ? ` · ${formatShortTime(endedAt)}` : ''}`}
            </span>
          </div>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-primary btn-compact"
              onClick={() => setShareCardOpen(true)}
            >
              <Share2 size={16} aria-hidden="true" />
              <span>Share result</span>
            </button>
            {isBanker && !confirmReopen && (
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => {
                  setReopenError(null);
                  setConfirmReopen(true);
                }}
              >
                <RotateCcw size={16} aria-hidden="true" />
                <span>Reopen game</span>
              </button>
            )}
          </div>
        </div>

        <div className="gameover-hero-body">
          <h1 className="gameover-winner-title">
            {winners.length > 1
              ? `Tie: ${winners.map((w) => w.player.name).join(' & ')}`
              : winners.length === 1
                ? `${winners[0].player.name} wins`
                : 'Game completed'}
          </h1>
          {headlineStanding && (
            <div className="gameover-networth-row">
              <span className="text-sm text-muted">Winning net worth</span>
              <span className="wallet-balance-value tabular-nums">
                {fmt(headlineStanding.netWorth)}
              </span>
            </div>
          )}
          <p className="text-xs text-muted">
            {includeAssetValues
              ? 'Ranked by net worth (Cash − active mortgages + properties + houses/hotels).'
              : 'Ranked by net worth (Cash − active mortgages).'}
          </p>
        </div>

        {isBanker && confirmReopen && (
          <div className="wallet-shortcut-confirm stack-xs" role="region" aria-label="Confirm reopen game">
            <p className="text-sm">
              Reopen this game? Payments, mortgages, and edits will resume for everyone.
            </p>
            <div className="banker-confirm-row">
              <button
                type="button"
                className="btn btn-primary btn-compact"
                disabled={reopenBusy}
                onClick={handleConfirmReopen}
              >
                {reopenBusy ? 'Reopening...' : 'Confirm Reopen'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                disabled={reopenBusy}
                onClick={() => {
                  setConfirmReopen(false);
                  setReopenError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {reopenError && (
          <div className="table-inline-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{reopenError}</span>
          </div>
        )}
      </section>

      <section className="panel stack-md" aria-label="Final standings">
        <div className="row-between">
          <h2>Final standings</h2>
          <span className="pill tabular-nums">{standings.length} players</span>
        </div>

        <ul className="player-list">
          {standings.map((entry) => {
            const { player } = entry;
            const isSelf = player.id === playerId;
            const isBankrupt = player.status === 'bankrupt';
            const isLeader = entry.rank === 1 && !isBankrupt;
            const colorStyle = getPlayerColorStyle(player.color);

            return (
              <li
                key={player.id}
                style={colorStyle}
                className={[
                  'standing-row',
                  colorStyle ? 'player-row--colored' : '',
                  isLeader ? 'standing-row--winner' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="standing-top">
                  <div className="player-name-row">
                    <span
                      className={
                        isLeader
                          ? 'standing-rank standing-rank--first tabular-nums'
                          : 'standing-rank tabular-nums'
                      }
                    >
                      #{entry.rank}
                    </span>
                    {player.color && <span className="seat-dot" aria-hidden="true" />}
                    <span className="player-name">{player.name}</span>
                    {isSelf && <span className="pill">You</span>}
                    {isBankrupt && <span className="pill pill-danger">Bankrupt</span>}
                  </div>
                  <span
                    className={
                      entry.netWorth < 0
                        ? 'player-balance player-balance--negative tabular-nums'
                        : 'player-balance tabular-nums'
                    }
                  >
                    {fmt(entry.netWorth)}
                  </span>
                </div>

                <div className="standing-breakdown tabular-nums">
                  <span>Cash {fmt(entry.cashBalance)}</span>
                  {entry.activeMortgagePayoff > 0 && (
                    <span>Mortgages -{fmt(entry.activeMortgagePayoff)}</span>
                  )}
                  {includeAssetValues && !isBankrupt && (
                    <>
                      <span>Properties +{fmt(entry.propertyValue)}</span>
                      <span>Houses/Hotels +{fmt(entry.buildingValue)}</span>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="panel stack-md" aria-label="Game statistics">
        <div className="row-between">
          <div className="row">
            <BarChart3 size={20} aria-hidden="true" />
            <h2>Player &amp; game stats</h2>
          </div>
          <span className="pill">Final</span>
        </div>

        <div className="pay-recipient-list" role="tablist" aria-label="Inspect player statistics">
          {standings.map((entry) => {
            const isSelected = entry.player.id === selectedPlayerId;
            const colorStyle = getPlayerColorStyle(entry.player.color);
            return (
              <button
                key={entry.player.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                style={colorStyle}
                className={[
                  'pay-recipient-pill',
                  isSelected ? 'pay-recipient-pill--active' : '',
                  isSelected && colorStyle ? 'pay-recipient-pill--colored' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setSelectedPlayerId(entry.player.id)}
              >
                {entry.player.color && <span className="seat-dot" aria-hidden="true" />}
                <span>{entry.player.id === playerId ? `${entry.player.name} (You)` : entry.player.name}</span>
              </button>
            );
          })}
        </div>

        <StatsPanels
          room={room}
          targetPlayerId={selectedPlayerId}
          viewerId={playerId}
          showBankerEconomy
        />
      </section>

      <ShareCardSheet
        open={shareCardOpen}
        room={room}
        onClose={() => setShareCardOpen(false)}
      />
    </div>
  );
}
