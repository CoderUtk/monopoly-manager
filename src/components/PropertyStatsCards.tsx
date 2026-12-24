import type { RoomState } from '../types/game';
import { computePropertyStats, type PlayerRentRow } from '../lib/propertyStats';
import { formatCurrency } from '../lib/format';

export function PropertyStatsCards({
  room,
  playerId,
  playerName,
}: {
  room: RoomState;
  playerId: string;
  /** null when the viewer is looking at their own stats. */
  playerName: string | null;
}) {
  const { table, earned, paid } = computePropertyStats(room, playerId);
  const { currencySymbol, currencyLocale } = room.meta;
  const fmt = (amount: number) => formatCurrency(amount, currencySymbol, currencyLocale);
  const who = playerName ?? 'You';

  const playerCard = (title: string, rows: PlayerRentRow[]) => (
    <div className="stats-card">
      <span className="stats-card-title">{title}</span>
      <div className="stats-kv-list">
        {rows.length === 0 && <span className="stats-kv-label">No rent recorded yet</span>}
        {rows.map((row) => (
          <div key={row.propertyId} className="stats-kv-row">
            <span className="stats-kv-label">{row.name}</span>
            <span className="stats-kv-value tabular-nums">{fmt(row.amount)}</span>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <div className="stats-card stats-card--wide">
        <span className="stats-card-title">Property rent</span>
        <div className="stats-kv-list">
          {table.length === 0 && <span className="stats-kv-label">No rent recorded yet</span>}
          {table.map((row) => (
            <div key={row.propertyId} className="stats-kv-row">
              <span className="stats-kv-label">
                {row.name} · paid {row.times}×
                {row.returnPct !== null && ` · ${row.returnPct}% return`}
              </span>
              <span className="stats-kv-value tabular-nums">{fmt(row.total)}</span>
            </div>
          ))}
        </div>
      </div>
      {playerCard(`${who}: rent earned`, earned)}
      {playerCard(`${who}: rent paid`, paid)}
    </>
  );
}
