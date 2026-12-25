import { useState, type FormEvent } from 'react';
import { AlertTriangle, ChevronDown, Home, Hotel, MapPinned } from 'lucide-react';
import type { RoomState } from '../types/game';
import { assignProperty } from '../lib/propertyActions';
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
import { AmountField, BuildControls, PropertyControls, type Run } from './PropertyControls';
import { propertyTint } from './propertyTint';
import './LedgerViews.css';

/** Small houses, or one hotel, like the pieces on the board. */
function Buildings({ level }: { level: number }) {
  if (level === 0) return null;
  const label = levelLabel(level);
  return (
    <span
      className={level === HOTEL_LEVEL ? 'property-buildings property-buildings--hotel' : 'property-buildings'}
      role="img"
      aria-label={label}
      title={label}
    >
      {level === HOTEL_LEVEL ? (
        <Hotel size={18} aria-hidden="true" />
      ) : (
        Array.from({ length: level }, (_, i) => <Home key={i} size={14} aria-hidden="true" />)
      )}
    </span>
  );
}

function RowError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="ledger-inline-alert" role="alert">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>{message}</span>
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
  const isPlayer =
    status === 'active' && !isBanker && activePlayers.some((player) => player.id === playerId);
  const unowned = sortedProperties(room).filter((property) => !property.ownerId);
  // No preselection: a stray or repeated tap must not charge anyone.
  const chosen = unowned.find((property) => property.id === propertyChoice);
  // The Banker picks who and how much; a player buys for themselves at the list price.
  const chosenBuyer = activePlayers.some((player) => player.id === buyerChoice) ? buyerChoice : '';
  const buyerId = isBanker ? chosenBuyer : playerId;
  const priceValue = (isBanker ? price : null) ?? (chosen ? String(chosen.price) : '');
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

      {(isBanker || isPlayer) && unowned.length > 0 && (
        <section className="panel stack-md" aria-label={isBanker ? 'Assign property' : 'Buy a property'}>
          <div className="row">
            <MapPinned size={20} aria-hidden="true" />
            <h2>{isBanker ? 'Assign property' : 'Buy a property'}</h2>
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
              {isBanker && (
                <>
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
                </>
              )}
            </div>
            <RowError message={errorFor('assign')} />
            <button type="submit" className="btn btn-primary" disabled={busy || !chosen || !buyerId}>
              {isBanker
                ? 'Assign'
                : chosen
                  ? `Buy ${chosen.name} for ${money(chosen.price)}`
                  : 'Buy'}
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
            <ul className="ledger-list property-grid">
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
                        <Buildings level={property.level} />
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
                        money={money}
                      />
                    </details>
                  )}
                  {isPlayer &&
                    owner.id === playerId &&
                    property.color !== 'white' &&
                    property.level < HOTEL_LEVEL &&
                    !isMortgaged(room, property.id) && (
                      <details>
                        <summary className="ledger-details-summary">
                          <span>Build</span>
                          <ChevronDown size={16} aria-hidden="true" />
                        </summary>
                        <BuildControls
                          key={`${property.id}-${property.level}`}
                          property={property}
                          actorId={playerId}
                          busy={busy}
                          run={run}
                          money={money}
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
        <ul className="ledger-list property-grid">
          {unowned.map((property) => {
            const tint = propertyTint(property.color);
            return (
              <li
                key={property.id}
                style={tint.style}
                title={tint.title}
                className={`mortgage-title-group ${tint.className}`}
              >
                <span className="mortgage-property-name">{property.name}</span>
                <span className="text-sm text-muted tabular-nums">{money(property.price)}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
