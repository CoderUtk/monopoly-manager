import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  DEFAULT_PROPERTIES,
  MAX_PROPERTIES,
  MAX_PROPERTY_NAME_LENGTH,
} from '../lib/propertyCatalog';

export interface PropertyRow {
  name: string;
  /** Digits only while editing. */
  price: string;
}

export function defaultPropertyRows(): PropertyRow[] {
  return DEFAULT_PROPERTIES.map(({ name, price }) => ({ name, price: String(price) }));
}

export function PropertyListEditor({
  rows,
  onChange,
  disabled,
}: {
  rows: PropertyRow[];
  onChange: (rows: PropertyRow[]) => void;
  disabled: boolean;
}) {
  const update = (index: number, patch: Partial<PropertyRow>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <div className="stack-sm">
      <span className="field-hint">{rows.length} properties. Edit names and prices to match your board.</span>
      <ul className="property-editor">
        {rows.map((row, index) => (
          <li key={index} className="property-editor-row">
            <input
              type="text"
              className="input"
              aria-label={`Property ${index + 1} name`}
              maxLength={MAX_PROPERTY_NAME_LENGTH}
              value={row.name}
              onChange={(event) => update(index, { name: event.target.value })}
              disabled={disabled}
            />
            <input
              type="text"
              inputMode="numeric"
              className="input tabular-nums"
              aria-label={`Property ${index + 1} price`}
              maxLength={8}
              value={row.price}
              onChange={(event) => update(index, { price: event.target.value.replace(/\D/g, '') })}
              disabled={disabled}
            />
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              aria-label={`Remove ${row.name || `property ${index + 1}`}`}
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
              disabled={disabled}
            >
              <Trash2 size={18} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="row-wrap">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => onChange([...rows, { name: '', price: '' }])}
          disabled={disabled || rows.length >= MAX_PROPERTIES}
        >
          <Plus size={18} aria-hidden="true" />
          <span>Add property</span>
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => onChange(defaultPropertyRows())}
          disabled={disabled}
        >
          <RotateCcw size={18} aria-hidden="true" />
          <span>Reset to default</span>
        </button>
      </div>
    </div>
  );
}
