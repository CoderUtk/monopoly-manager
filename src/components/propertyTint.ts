import type { CSSProperties } from 'react';
import type { PropertyColor } from '../types/game';
import { getPlayerColorStyle } from '../lib/colors';
import './LedgerViews.css';

/** Highlight a row in its board colour. White and uncoloured rows get a plain outline. */
export function propertyTint(color?: PropertyColor): {
  className: string;
  style?: CSSProperties;
  title?: string;
} {
  return {
    className: 'property-tint',
    style: color && color !== 'white' ? getPlayerColorStyle(color) : undefined,
    title: color ? `${color} group` : undefined,
  };
}
