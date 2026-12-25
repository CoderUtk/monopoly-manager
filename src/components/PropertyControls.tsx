import { useState } from 'react';
import type { Player, Property, RoomState } from '../types/game';
import { moveProperty, returnProperty, setPropertyLevel } from '../lib/propertyActions';
import { HOTEL_LEVEL, levelLabel, returnRefund, saleRefund } from '../lib/propertyCatalog';

export type Run = (rowId: string, mutator: (room: RoomState) => RoomState) => Promise<boolean>;

const digits = (value: string) => value.replace(/\D/g, '').slice(0, 8);

export function AmountField({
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

export function PropertyControls({
  property,
  others,
  actorId,
  busy,
  run,
  money,
}: {
  property: Property;
  others: Player[];
  actorId: string;
  busy: boolean;
  run: Run;
  money: (amount: number) => string;
}) {
  const [targetId, setTargetId] = useState('');
  const [level, setLevel] = useState(Math.min(property.level + 1, HOTEL_LEVEL));
  /** null means "use the suggested amount". */
  const [buildAmount, setBuildAmount] = useState<string | null>(null);
  const [refund, setRefund] = useState<string | null>(null);
  const [salePrice, setSalePrice] = useState('');
  const levels = Array.from({ length: HOTEL_LEVEL + 1 }, (_, i) => i).filter(
    (i) => i !== property.level && (property.color !== 'white' || i < property.level)
  );
  const nextLevel = levels.includes(level) ? level : levels[0];
  const up = nextLevel > property.level;
  const buildValue = buildAmount ?? (up ? '' : String(saleRefund(property, nextLevel)));
  const refundValue = refund ?? String(returnRefund(property));
  const propertyId = property.id;
  // Money is involved, so no default buyer.
  const target = others.some((player) => player.id === targetId) ? targetId : '';

  return (
    <div className="stack-sm">
      {levels.length > 0 && (
        <>
          <div className="mortgage-form-grid">
            <div className="field">
              <label className="field-label" htmlFor={`level-${propertyId}`}>
                Buildings
              </label>
              <select
                id={`level-${propertyId}`}
                className="select"
                value={nextLevel}
                onChange={(event) => {
                  setLevel(Number(event.target.value));
                  setBuildAmount(null);
                }}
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
              label={up ? 'Cost to player' : 'Refund to player'}
              value={buildValue}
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
                  amount: Number(buildValue),
                  actorId,
                })
              );
              if (ok) setBuildAmount(null);
            }}
          >
            Set buildings
          </button>
        </>
      )}

      {others.length > 0 && (
        <>
          <div className="mortgage-form-grid">
            <div className="field">
              <label className="field-label" htmlFor={`target-${propertyId}`}>
                New owner
              </label>
              <select
                id={`target-${propertyId}`}
                className="select"
                value={target}
                onChange={(event) => setTargetId(event.target.value)}
                disabled={busy}
              >
                <option value="">Choose player</option>
                {others.map((player) => (
                  <option key={player.id} value={player.id}>
                    {player.name}
                  </option>
                ))}
              </select>
            </div>
            <AmountField
              id={`sale-${propertyId}`}
              label="They pay the owner"
              value={salePrice}
              onChange={setSalePrice}
              disabled={busy}
            />
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !target}
            onClick={() =>
              void run(propertyId, (room) =>
                moveProperty(room, {
                  propertyId,
                  playerId: target,
                  amount: Number(salePrice),
                  actorId,
                })
              )
            }
          >
            {Number(salePrice) > 0 ? `Sell for ${money(Number(salePrice))}` : 'Move (no money)'}
          </button>
        </>
      )}

      <AmountField
        id={`refund-${propertyId}`}
        label="Bank pays on return"
        value={refundValue}
        onChange={setRefund}
        disabled={busy}
      />
      <button
        type="button"
        className="btn btn-ghost"
        disabled={busy}
        onClick={() =>
          void run(propertyId, (room) =>
            returnProperty(room, { propertyId, refund: Number(refundValue), actorId })
          )
        }
      >
        Return to Bank
      </button>
    </div>
  );
}

/** What an owner may do without the Banker: add houses or a hotel. */
export function BuildControls({
  property,
  actorId,
  busy,
  run,
  money,
}: {
  property: Property;
  actorId: string;
  busy: boolean;
  run: Run;
  money: (amount: number) => string;
}) {
  const [level, setLevel] = useState(property.level + 1);
  const [cost, setCost] = useState('');
  const propertyId = property.id;
  const levels = Array.from({ length: HOTEL_LEVEL - property.level }, (_, i) => property.level + 1 + i);

  return (
    <div className="stack-sm">
      <div className="mortgage-form-grid">
        <div className="field">
          <label className="field-label" htmlFor={`own-level-${propertyId}`}>
            Buildings
          </label>
          <select
            id={`own-level-${propertyId}`}
            className="select"
            value={level}
            onChange={(event) => setLevel(Number(event.target.value))}
            disabled={busy}
          >
            {levels.map((i) => (
              <option key={i} value={i}>
                {levelLabel(i)}
              </option>
            ))}
          </select>
        </div>
        <AmountField
          id={`own-cost-${propertyId}`}
          label="Cost, from the title card"
          value={cost}
          onChange={setCost}
          disabled={busy}
        />
      </div>
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy || !Number(cost)}
        onClick={async () => {
          const ok = await run(propertyId, (room) =>
            setPropertyLevel(room, { propertyId, level, amount: Number(cost), actorId })
          );
          if (ok) setCost('');
        }}
      >
        {Number(cost) ? `Build for ${money(Number(cost))}` : 'Build'}
      </button>
    </div>
  );
}
