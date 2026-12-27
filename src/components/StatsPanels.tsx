import { useMemo } from 'react';
import { formatCurrency } from '../lib/format';
import { computeRoomStats } from '../lib/stats';
import { PropertyStatsCards } from './PropertyStatsCards';
import type { RoomState } from '../types/game';
import './LedgerViews.css';

export interface StatsPanelsProps {
  room: RoomState;
  targetPlayerId: string;
  viewerId: string;
  showBankerEconomy: boolean;
  showPersonalStats?: boolean;
}

export function StatsPanels({
  room,
  targetPlayerId,
  viewerId,
  showBankerEconomy,
  showPersonalStats = true,
}: StatsPanelsProps) {
  const { personal, banker } = useMemo(
    () => computeRoomStats(room, targetPlayerId),
    [room, targetPlayerId]
  );

  const isViewingSelf = targetPlayerId === viewerId;
  const targetName = room.players[targetPlayerId]?.name ?? 'Player';
  const { currencySymbol, currencyLocale } = room.meta;
  const fmt = (val: number) => formatCurrency(val, currencySymbol, currencyLocale);

  const netFormatted =
    personal.netFromStart > 0
      ? `+${fmt(personal.netFromStart)}`
      : personal.netFromStart < 0
        ? `-${fmt(Math.abs(personal.netFromStart))}`
        : fmt(0);

  return (
    <div className="stats-grid">
      {showPersonalStats && (
        <>
          <div className="stats-card">
        <span className="stats-card-title">Cash flow</span>
        <div className="stats-kv-list">
          <div className="stats-kv-row">
            <span className="stats-kv-label">Earned</span>
            <span className="stats-kv-value stats-kv-value--in tabular-nums">
              +{fmt(personal.earned)}
            </span>
          </div>
          <div className="stats-kv-row">
            <span className="stats-kv-label">Spent</span>
            <span className="stats-kv-value stats-kv-value--out tabular-nums">
              -{fmt(personal.spent)}
            </span>
          </div>
          <div className="stats-kv-row">
            <span className="stats-kv-label">Net cash vs start</span>
            <span
              className={[
                'stats-kv-value',
                'tabular-nums',
                personal.netFromStart > 0
                  ? 'stats-kv-value--in'
                  : personal.netFromStart < 0
                    ? 'stats-kv-value--out'
                    : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {netFormatted}
            </span>
          </div>
        </div>
      </div>

      <div className="stats-card">
        <span className="stats-card-title">Pass Start</span>
        <div className="stats-kv-list">
          <div className="stats-kv-row">
            <span className="stats-kv-label">Laps completed</span>
            <span className="stats-kv-value tabular-nums">{personal.passStartLaps}</span>
          </div>
          <div className="stats-kv-row">
            <span className="stats-kv-label">Salary earned</span>
            <span className="stats-kv-value stats-kv-value--in tabular-nums">
              {fmt(personal.passStartEarned)}
            </span>
          </div>
        </div>
      </div>

      <div className="stats-card">
        <span className="stats-card-title">Rivals</span>
        <div className="stats-kv-list">
          <div className="stats-kv-row">
            <span className="stats-kv-label">
              {isViewingSelf ? 'Paid you most' : `Paid ${targetName} most`}
            </span>
            <span className="stats-kv-value tabular-nums">
              {personal.paidMeMost
                ? `${personal.paidMeMost.name} (${fmt(personal.paidMeMost.amount)})`
                : '—'}
            </span>
          </div>
          <div className="stats-kv-row">
            <span className="stats-kv-label">
              {isViewingSelf ? 'You paid most' : `${targetName} paid most`}
            </span>
            <span className="stats-kv-value tabular-nums">
              {personal.iPaidMost
                ? `${personal.iPaidMost.name} (${fmt(personal.iPaidMost.amount)})`
                : '—'}
            </span>
          </div>
        </div>
      </div>

      <div className="stats-card">
        <span className="stats-card-title">Board events</span>
        <div className="stats-kv-list">
          <div className="stats-kv-row">
            <span className="stats-kv-label">Club paid</span>
            <span className="stats-kv-value tabular-nums">{fmt(personal.clubPaid)}</span>
          </div>
          <div className="stats-kv-row">
            <span className="stats-kv-label">Rest House</span>
            <span className="stats-kv-value stats-kv-value--in tabular-nums">
              +{fmt(personal.restHouseCollected)}
            </span>
          </div>
          <div className="stats-kv-row">
            <span className="stats-kv-label">Jail fines</span>
            <span className="stats-kv-value tabular-nums">{fmt(personal.jailPaid)}</span>
          </div>
        </div>
      </div>

      <div className="stats-card stats-card--wide">
        <span className="stats-card-title">Mortgages</span>
        <div className="stats-kv-list">
          <div className="stats-kv-row">
            <span className="stats-kv-label">
              Active debt ({personal.activeMortgageCount}{' '}
              {personal.activeMortgageCount === 1 ? 'property' : 'properties'})
            </span>
            <span className="stats-kv-value tabular-nums">
              {fmt(personal.activeMortgagePayoff)}
            </span>
          </div>
          <div className="stats-kv-row">
            <span className="stats-kv-label">Interest paid</span>
            <span className="stats-kv-value tabular-nums">
              {fmt(personal.mortgageInterestPaid)}
            </span>
          </div>
        </div>
      </div>

      {room.meta.trackProperties && (
        <PropertyStatsCards
          room={room}
          playerId={targetPlayerId}
          playerName={isViewingSelf ? null : targetName}
        />
      )}
        </>
      )}

      {showBankerEconomy && (
        <div className="stats-card stats-card--wide" aria-label="Banker economy split">
          <span className="stats-card-title">Bank &amp; table economy</span>
          <div className="economy-bar" aria-hidden="true">
            <div className="economy-bar-bank" style={{ width: `${banker.bankSharePct}%` }} />
            <div
              className="economy-bar-players"
              style={{ width: `${banker.playersSharePct}%` }}
            />
          </div>
          <div className="stats-kv-list">
            <div className="stats-kv-row">
              <span className="stats-kv-label">Bank vault left ({banker.bankSharePct}%)</span>
              <span className="stats-kv-value tabular-nums">{fmt(banker.bankBalance)}</span>
            </div>
            <div className="stats-kv-row">
              <span className="stats-kv-label">
                Players&apos; cash ({banker.playersSharePct}%)
              </span>
              <span className="stats-kv-value tabular-nums">{fmt(banker.playersCashTotal)}</span>
            </div>
            <div className="stats-kv-row">
              <span className="stats-kv-label">
                Active mortgage debt ({banker.activeMortgageCount})
              </span>
              <span className="stats-kv-value tabular-nums">
                {fmt(banker.activeMortgagePayoff)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
