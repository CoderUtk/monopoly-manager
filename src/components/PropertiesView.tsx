import { useState, type FormEvent } from 'react';
import { AlertTriangle, ChevronDown, MapPinned } from 'lucide-react';
import type { Player, Property, RoomState } from '../types/game';
import {
  assignProperty,
  moveProperty,
  returnProperty,
  setPropertyLevel,
} from '../lib/propertyActions';
import {
  comboPartners,
  hasDoubleRent,
  holdsCombo,
  HOTEL_LEVEL,
  isMortgaged,
  levelLabel,
  ownedProperties,
  sortedProperties,
} from '../lib/propertyCatalog';
import { formatCurrency } from '../lib/format';
import { runRoomMutation } from '../lib/roomStore';
import { propertyTint } from './propertyTint';
import './LedgerViews.css';

type Run = (rowId: string, mutator: (room: RoomState) => RoomState) => Promise<boolean>;

const digits = (value: string) => value.replace(/\D/g, '').slice(0, 8);

function RowError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="ledger-inline-alert" role="alert">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

function AmountField({
  id,
  label,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        className="input tabular-nums"
        placeholder="0"
        value={value}
        onChange={(event) => onChange(digits(event.target.value))}
        disabled={disabled}
      />
    </div>
  );
}

function PropertyControls({
  property,
  others,
  actorId,
  busy,
  run,
}: {
  property: Property;
  others: Player[];
  actorId: string;
  busy: boolean;
  run: Run;
}) {
  const [targetId, setTargetId] = useState('');
  const [level, setLevel] = useState(Math.min(property.level + 1, HOTEL_LEVEL));
  const [buildAmount, setBuildAmount] = useState('');
  const [refund, setRefund] = useState('');
  const target = targetId || others[0]?.id || '';
  const levels = Array.from({ length: HOTEL_LEVEL + 1 }, (_, i) => i).filter(
    (i) => i !== property.level
  );
  const nextLevel = level === property.level ? levels[0] : level;
  const propertyId = property.id;

  return (
    <div className="stack-sm">
      <div className="mortgage-form-grid">
        <div className="field">
          <label className="field-label" htmlFor={`level-${propertyId}`}>
            Buildings
          </label>
          <select
            id={`level-${propertyId}`}
            className="select"
            value={nextLevel}
            onChange={(event) => setLevel(Number(event.target.value))}
            disabled={busy}
          >
            {levels.map((i) => (
              <option key={i} value={i}>
                {levelLabel(i) || 'No buildings'}
              </option>
            ))}
          </select>
        </div>
        <AmountField
          id={`build-${propertyId}`}
          label={nextLevel > property.level ? 'Cost to player' : 'Refund to player'}
          value={buildAmount}
          onChange={setBuildAmount}
          disabled={busy}
        />
      </div>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={busy}
        onClick={async () => {
          const ok = await run(propertyId, (room) =>
            setPropertyLevel(room, {
              propertyId,
              level: nextLevel,
              amount: Number(buildAmount),
              actorId,
            })
          );
          if (ok) setBuildAmount('');
        }}
      >
        Set buildings
      </button>

      {others.length > 0 && (
        <div className="row-wrap">
          <select
            className="select"
            aria-label={`Move ${property.name} to`}
            value={target}
            onChange={(event) => setTargetId(event.target.value)}
            disabled={busy}
          >
            {others.map((player) => (
              <option key={player.id} value={player.id}>
                {player.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() =>
              void run(propertyId, (room) =>
                moveProperty(room, { propertyId, playerId: target, actorId })
              )
            }
          >
            Move (no money)
          </button>
        </div>
      )}

      <AmountField
        id={`refund-${propertyId}`}
        label="Bank pays on return"
        value={refund}
        onChange={setRefund}
        disabled={busy}
      />
      <button
        type="button"
        className="btn btn-ghost"
        disabled={busy}
        onClick={() =>
          void run(propertyId, (room) =>
            returnProperty(room, { propertyId, refund: Number(refund), actorId })
          )
        }
      >
        Return to Bank
      </button>
    </div>
  );
}

export function PropertiesView({ room, playerId }: { room: RoomState; playerId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ rowId: string; message: string } | null>(null);
  const [propertyChoice, setPropertyChoice] = useState('');
  const [buyerChoice, setBuyerChoice] = useState('');
  /** null means "use the list price". */
  const [price, setPrice] = useState<string | null>(null);

  const { currencySymbol, currencyLocale, bankerId, status } = room.meta;
  const money = (amount: number) => formatCurrency(amount, currencySymbol, currencyLocale);
  const activePlayers = Object.values(room.players ?? {})
    .filter((player) => player.status === 'active')
    .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  const isBanker = status === 'active' && playerId === bankerId;
  const unowned = sortedProperties(room).filter((property) => !property.ownerId);
  // No preselection: a stray or repeated tap must not charge anyone.
  const chosen = unowned.find((property) => property.id === propertyChoice);
  const buyerId = activePlayers.some((player) => player.id === buyerChoice) ? buyerChoice : '';
  const priceValue = price ?? (chosen ? String(chosen.price) : '');
  const errorFor = (rowId: string) => (error?.rowId === rowId ? error.message : null);

  const run: Run = async (rowId, mutator) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    const result = await runRoomMutation(room.meta.code, mutator);
    setBusy(false);
    if (!result.ok) {
      setError({ rowId, message: result.error });
    }
    return result.ok;
  };

  async function handleAssign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chosen || !buyerId) return;
    const ok = await run('assign', (latest) =>
      assignProperty(latest, {
        propertyId: chosen.id,
        playerId: buyerId,
        amount: Number(priceValue),
        actorId: playerId,
      })
    );
    if (ok) {
      setPrice(null);
      setPropertyChoice('');
      setBuyerChoice('');
    }
  }

  return (
    <div className="stack-md">
      {status === 'ended' && (
        <section className="panel" role="status">
          <p className="text-sm text-muted">Game ended. Properties are read-only.</p>
        </section>
      )}

      {isBanker && unowned.length > 0 && (
        <section className="panel stack-md" aria-label="Assign property">
          <div className="row">
            <MapPinned size={20} aria-hidden="true" />
            <h2>Assign property</h2>
          </div>
          <form className="stack-md" onSubmit={handleAssign} noValidate>
            <div className="mortgage-form-grid">
              <div className="field">
                <label className="field-label" htmlFor="assign-property">
                  Property
                </label>
                <select
                  id="assign-property"
                  className="select"
                  value={chosen?.id ?? ''}
                  onChange={(event) => {
                    setPropertyChoice(event.target.value);
                    setPrice(null);
                    setError(null);
                  }}
                  disabled={busy}
                >
                  <option value="">Choose property</option>
                  {unowned.map((property) => (
                    <option key={property.id} value={property.id}>
                      {property.name} · {money(property.price)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="assign-player">
                  Player
                </label>
                <select
                  id="assign-player"
                  className="select"
                  value={buyerId}
                  onChange={(event) => setBuyerChoice(event.target.value)}
                  disabled={busy}
                >
                  <option value="">Choose player</option>
                  {activePlayers.map((player) => (
                    <option key={player.id} value={player.id}>
                      {player.name}
                    </option>
                  ))}
                </select>
              </div>
              <AmountField
                id="assign-price"
                label={`Price paid to Bank (${currencySymbol})`}
                value={priceValue}
                onChange={setPrice}
                disabled={busy}
              />
            </div>
            <RowError message={errorFor('assign')} />
            <button type="submit" className="btn btn-primary" disabled={busy || !chosen || !buyerId}>
              Assign
            </button>
          </form>
        </section>
      )}

      {activePlayers.map((owner) => {
        const owned = ownedProperties(room, owner.id);
        if (owned.length === 0) return null;
        return (
          <section key={owner.id} className="panel stack-sm" aria-label={`${owner.name} properties`}>
            <div className="row-between">
              <h2>{owner.id === playerId ? `${owner.name} (You)` : owner.name}</h2>
              <span className="pill tabular-nums">{owned.length}</span>
            </div>
            <ul className="ledger-list">
              {owned.map((property) => {
                const tint = propertyTint(property.color);
                const partners = comboPartners(room, property.id);
                return (
                <li
                  key={property.id}
                  style={tint.style}
                  title={tint.title}
                  className={`mortgage-row ${tint.className}`}
                >
                  <div className="mortgage-row-top">
                    <div className="mortgage-title-group">
                      <span className="mortgage-property-name">{property.name}</span>
                      <div className="mortgage-owner-row">
                        <span className="tabular-nums">{money(property.price)}</span>
                        {property.level > 0 && (
                          <span className="pill">{levelLabel(property.level)}</span>
                        )}
                        {hasDoubleRent(room, property.id) && (
                          <span className="pill pill-accent">2× rent</span>
                        )}
                        {holdsCombo(room, property.id) && (
                          <span className="pill pill-accent">Combo</span>
                        )}
                        {isMortgaged(room, property.id) && (
                          <span className="pill pill-danger">Mortgaged</span>
                        )}
                      </div>
                      {partners.length > 0 && (
                        <span className="text-xs text-muted">
                          Combo with {partners.map((partner) => partner.name).join(', ')}
                        </span>
                      )}
                    </div>
                  </div>
                  {isBanker && (
                    <details>
                      <summary className="ledger-details-summary">
                        <span>Manage</span>
                        <ChevronDown size={16} aria-hidden="true" />
                      </summary>
                      <PropertyControls
                        key={`${property.id}-${property.level}`}
                        property={property}
                        others={activePlayers.filter((player) => player.id !== owner.id)}
                        actorId={playerId}
                        busy={busy}
                        run={run}
                      />
                    </details>
                  )}
                  <RowError message={errorFor(property.id)} />
                </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section className="panel stack-sm" aria-label="Bank properties">
        <div className="row-between">
          <h2>With the Bank</h2>
          <span className="pill tabular-nums">{unowned.length}</span>
        </div>
        <ul className="ledger-list">
          {unowned.map((property) => {
            const tint = propertyTint(property.color);
            return (
              <li
                key={property.id}
                style={tint.style}
                title={tint.title}
                className={`row-between ${tint.className}`}
              >
                <span>{property.name}</span>
                <span className="text-muted tabular-nums">{money(property.price)}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
