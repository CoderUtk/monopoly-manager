import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { AlertTriangle, Delete, Landmark, Send, X } from 'lucide-react';
import type { Player, RoomState } from '../types/game';
import { applyPayment } from '../lib/ledger';
import { assignProperty, setPropertyLevel } from '../lib/propertyActions';
import { BankPurchase, purchaseTarget, type Purchase } from './BankPurchase';
import { getPlayerColorStyle } from '../lib/colors';
import { computeQuickChips, formatCurrency } from '../lib/format';
import { runRoomMutation } from '../lib/roomStore';
import { hasDoubleRent, holdsCombo, isMortgaged, levelLabel, ownedProperties } from '../lib/propertyCatalog';
import './TableView.css';

export type PaySheetMode = 'player_pay' | 'bank_pay';

const PLAYER_NOTE_SHORTCUTS = ['Rent', 'Tax', 'House', 'Utility', 'Auction', 'Fine'] as const;
const BANK_NOTE_SHORTCUTS = ['Pass Start', 'Dividend', 'Prize', 'Refund', 'Rent'] as const;

export interface PaySheetProps {
  open: boolean;
  mode: PaySheetMode;
  room: RoomState;
  me: Player;
  initialRecipientId?: string;
  onClose: () => void;
}

interface RecipientOption {
  id: string;
  label: string;
  isBank: boolean;
  player?: Player;
}

const MAX_AMOUNT_DIGITS = 8;
const MAX_AMOUNT_VALUE = 99_999_999;
const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0'] as const;

function applyKeypadInput(prev: string, input: string): string {
  if (input === 'Backspace') {
    return prev.slice(0, -1);
  }
  if (prev === '' && (input === '0' || input === '00')) {
    return '';
  }
  if (prev === '0') {
    return input === '0' || input === '00' ? '' : input;
  }
  if (prev.length + input.length > MAX_AMOUNT_DIGITS) {
    return prev;
  }
  return prev + input;
}

export function PaySheet({
  open,
  mode,
  room,
  me,
  initialRecipientId,
  onClose,
}: PaySheetProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const [recipientId, setRecipientId] = useState<string>('');
  const [amountStr, setAmountStr] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [propertyId, setPropertyId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [purchase, setPurchase] = useState<Purchase | null>(null);

  const activePlayers = useMemo(
    () =>
      Object.values(room.players ?? {})
        .filter((player) => player.status === 'active')
        .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id)),
    [room.players]
  );

  const recipients = useMemo<RecipientOption[]>(() => {
    if (mode === 'bank_pay') {
      return activePlayers.map((player) => ({
        id: player.id,
        label: player.id === me.id ? `${player.name} (You)` : player.name,
        isBank: false,
        player,
      }));
    }

    const otherPlayers = activePlayers
      .filter((player) => player.id !== me.id)
      .map((player) => ({
        id: player.id,
        label: player.name,
        isBank: false,
        player,
      }));

    return [{ id: 'BANK', label: 'Bank', isBank: true }, ...otherPlayers];
  }, [activePlayers, me.id, mode]);

  const recipientsRef = useRef<RecipientOption[]>(recipients);
  recipientsRef.current = recipients;
  const wasOpenRef = useRef<boolean>(false);

  const quickChips = useMemo(
    () => computeQuickChips(room.meta.startingCash, room.meta.passStartAmount),
    [room.meta.passStartAmount, room.meta.startingCash]
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      setAmountStr('');
      setNote('');
      setError(null);
      setSubmitting(false);
      return;
    }

    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    const availableRecipients = recipientsRef.current;

    if (justOpened) {
      setAmountStr('');
      setNote('');
      setError(null);
      setSubmitting(false);

      if (
        initialRecipientId &&
        availableRecipients.some((option) => option.id === initialRecipientId)
      ) {
        setRecipientId(initialRecipientId);
        return;
      }

      if (mode === 'player_pay') {
        const firstOtherPlayer = availableRecipients.find((option) => !option.isBank);
        setRecipientId(firstOtherPlayer ? firstOtherPlayer.id : 'BANK');
        return;
      }

      const selfOption = availableRecipients.find((option) => option.id === me.id);
      setRecipientId(selfOption ? selfOption.id : (availableRecipients[0]?.id ?? ''));
      return;
    }

    if (recipients.length > 0 && !recipients.some((option) => option.id === recipientId)) {
      const firstOther = recipients.find((option) => !option.isBank);
      setRecipientId(firstOther ? firstOther.id : recipients[0].id);
    }
  }, [open, mode, initialRecipientId, me.id, recipientId, recipients]);

  const applyAmountKey = useCallback(
    (input: string) => {
      if (submitting) {
        return;
      }
      setError(null);
      setAmountStr((prev) => applyKeypadInput(prev, input));
    },
    [submitting]
  );

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (submitting) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (/^[0-9]$/.test(event.key) || event.key === 'Backspace') {
        event.preventDefault();
        applyAmountKey(event.key);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [applyAmountKey, open, submitting]);

  useEffect(() => {
    setPropertyId('');
  }, [open, recipientId, note]);

  useEffect(() => {
    setPurchase(null);
  }, [open, recipientId]);

  const rentProperties =
    mode === 'player_pay' && room.meta.trackProperties && note.trim().toLowerCase() === 'rent'
      ? ownedProperties(room, recipientId)
      : [];

  const canPurchase =
    mode === 'player_pay' &&
    recipientId === 'BANK' &&
    Boolean(room.meta.trackProperties) &&
    me.status === 'active';
  const activePurchase = canPurchase ? purchase : null;
  const target = purchaseTarget(room, me.id, activePurchase);
  // Buying is always at the list price; building cost is typed from the title card.
  const fixedAmount = activePurchase?.kind === 'buy';
  const amount = fixedAmount ? (target?.price ?? 0) : amountStr ? Number(amountStr) : 0;
  const buildLevel = Math.max(activePurchase?.level ?? 0, (target?.level ?? 0) + 1);
  const selectedRecipient = recipients.find((option) => option.id === recipientId) ?? null;

  const { currencySymbol, currencyLocale, negativeLimit, bankBalance } = room.meta;
  const formattedAmount = formatCurrency(amount, currencySymbol, currencyLocale);
  const projectedSenderBalance = me.balance - amount;
  const projectedBankBalance = bankBalance - amount;
  const isOverdraft = mode === 'player_pay' && amount > 0 && projectedSenderBalance < -negativeLimit;
  const isBankInsufficient = mode === 'bank_pay' && amount > 0 && amount > bankBalance;
  const bankShortfall = isBankInsufficient ? amount - bankBalance : 0;
  const overdraftExcess = isOverdraft ? -negativeLimit - projectedSenderBalance : 0;
  const remainingHeadroom =
    mode === 'player_pay' && projectedSenderBalance < 0 && !isOverdraft
      ? negativeLimit + projectedSenderBalance
      : null;

  const isBankerAuthorized = mode === 'player_pay' || me.id === room.meta.bankerId;
  const canSubmit =
    !submitting &&
    isBankerAuthorized &&
    Boolean(selectedRecipient) &&
    Number.isInteger(amount) &&
    amount > 0 &&
    !isOverdraft &&
    !isBankInsufficient &&
    (!activePurchase || Boolean(target));

  function handleAddChip(chipValue: number) {
    if (submitting) {
      return;
    }
    setError(null);
    setAmountStr((prev) => {
      const current = prev ? Number(prev) : 0;
      const next = Math.min(MAX_AMOUNT_VALUE, current + chipValue);
      return next > 0 ? String(next) : '';
    });
  }

  function handleClear() {
    if (submitting) {
      return;
    }
    setError(null);
    setAmountStr('');
  }

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (!submitting && event.target === dialogRef.current) {
      onClose();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !selectedRecipient) {
      return;
    }

    setSubmitting(true);
    setError(null);

    const trimmedNote = note.trim();
    const result = await runRoomMutation(room.meta.code, (latestRoom) => {
      if (activePurchase && target) {
        const change = { propertyId: target.id, amount, actorId: me.id };
        return activePurchase.kind === 'buy'
          ? assignProperty(latestRoom, { ...change, playerId: me.id })
          : setPropertyLevel(latestRoom, { ...change, level: buildLevel });
      }
      return applyPayment(latestRoom, {
        type: mode === 'bank_pay' ? 'bank_pay' : 'transfer',
        fromId: mode === 'bank_pay' ? 'BANK' : me.id,
        toId: selectedRecipient.id,
        amount,
        actorId: me.id,
        note: trimmedNote || undefined,
        propertyId: propertyId || undefined,
      });
    });

    setSubmitting(false);

    if (!result.ok) {
      if (result.error.includes('does not own')) {
        setPropertyId('');
      }
      setError(result.error);
      return;
    }

    onClose();
  }

  const sheetTitle = mode === 'bank_pay' ? 'Bank payout' : 'Send payment';
  const noteShortcuts = mode === 'bank_pay' ? BANK_NOTE_SHORTCUTS : PLAYER_NOTE_SHORTCUTS;

  return (
    <dialog
      ref={dialogRef}
      className="pay-sheet"
      aria-labelledby="pay-sheet-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) {
          onClose();
        }
      }}
      onClick={handleBackdropClick}
    >
      <form className="pay-sheet-form" onSubmit={handleSubmit}>
        <div className="pay-sheet-header">
          <div className="stack-xs">
            <h2 id="pay-sheet-title">{sheetTitle}</h2>
            <p className="text-xs text-muted">
              {mode === 'bank_pay'
                ? 'Pay an active player directly from the Bank.'
                : `From ${me.name} to a player or the Bank.`}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close payment sheet"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="pay-sheet-body stack-sm">
          <div className="stack-xs">
            <span className="field-label" id="pay-recipient-label">
              Recipient
            </span>
            <div className="pay-recipient-list" role="group" aria-labelledby="pay-recipient-label">
              {recipients.map((option) => {
                const isSelected = option.id === recipientId;
                const playerColorStyle = option.player
                  ? getPlayerColorStyle(option.player.color)
                  : undefined;
                return (
                  <button
                    key={option.id}
                    type="button"
                    style={playerColorStyle}
                    className={
                      isSelected
                        ? option.player?.color
                          ? 'pay-recipient-pill pay-recipient-pill--active pay-recipient-pill--colored'
                          : 'pay-recipient-pill pay-recipient-pill--active'
                        : 'pay-recipient-pill'
                    }
                    aria-pressed={isSelected}
                    disabled={submitting}
                    onClick={() => {
                      setError(null);
                      setRecipientId(option.id);
                    }}
                  >
                    {option.isBank ? (
                      <Landmark size={16} aria-hidden="true" />
                    ) : (
                      option.player?.color && (
                        <span className="seat-dot" aria-hidden="true" />
                      )
                    )}
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {canPurchase && (
            <BankPurchase
              room={room}
              playerId={me.id}
              purchase={purchase}
              level={buildLevel}
              disabled={submitting}
              onChange={(next) => {
                setError(null);
                setAmountStr('');
                setPurchase(next);
              }}
            />
          )}

          <div className="pay-amount-bar">
            <div className="stack-xs">
              <span className="text-xs text-muted">Amount</span>
              <output
                aria-live="polite"
                className={
                  amount === 0
                    ? 'pay-amount-readout pay-amount-readout--zero tabular-nums'
                    : 'pay-amount-readout tabular-nums'
                }
              >
                {formattedAmount}
              </output>
            </div>
            {!fixedAmount && (
              <button
                type="button"
                className="pay-clear-btn"
                onClick={handleClear}
                disabled={submitting || amount === 0}
              >
                Clear
              </button>
            )}
          </div>

          <div className="pay-preview-list" aria-live="polite">
            {mode === 'player_pay' ? (
              <>
                <div className="pay-preview-row">
                  <span className="pay-preview-label">Your balance after transfer</span>
                  <strong
                    className={
                      projectedSenderBalance < 0
                        ? 'pay-preview-value tabular-nums text-danger'
                        : 'pay-preview-value tabular-nums'
                    }
                  >
                    {formatCurrency(me.balance, currencySymbol, currencyLocale)} →{' '}
                    {formatCurrency(projectedSenderBalance, currencySymbol, currencyLocale)}
                  </strong>
                </div>
                <div className="pay-preview-row">
                  <span className="pay-preview-label">
                    {selectedRecipient?.isBank
                      ? 'Bank after transfer'
                      : `${selectedRecipient?.player?.name ?? 'Recipient'} after transfer`}
                  </span>
                  <strong
                    className={
                      amount > 0
                        ? 'pay-preview-value tabular-nums text-success'
                        : 'pay-preview-value tabular-nums text-muted'
                    }
                  >
                    {selectedRecipient?.isBank
                      ? `${formatCurrency(bankBalance, currencySymbol, currencyLocale)} → ${formatCurrency(bankBalance + amount, currencySymbol, currencyLocale)}`
                      : selectedRecipient?.player
                        ? `${formatCurrency(selectedRecipient.player.balance, currencySymbol, currencyLocale)} → ${formatCurrency(selectedRecipient.player.balance + amount, currencySymbol, currencyLocale)}`
                        : '—'}
                  </strong>
                </div>
              </>
            ) : (
              <>
                <div className="pay-preview-row">
                  <span className="pay-preview-label">Bank balance after payout</span>
                  <strong
                    className={
                      isBankInsufficient
                        ? 'pay-preview-value tabular-nums text-danger'
                        : 'pay-preview-value tabular-nums'
                    }
                  >
                    {formatCurrency(bankBalance, currencySymbol, currencyLocale)} →{' '}
                    {formatCurrency(projectedBankBalance, currencySymbol, currencyLocale)}
                  </strong>
                </div>
                <div className="pay-preview-row">
                  <span className="pay-preview-label">
                    {selectedRecipient?.player
                      ? `${selectedRecipient.player.name} after payout`
                      : 'Recipient after payout'}
                  </span>
                  <strong
                    className={
                      amount > 0
                        ? 'pay-preview-value tabular-nums text-success'
                        : 'pay-preview-value tabular-nums text-muted'
                    }
                  >
                    {selectedRecipient?.player
                      ? `${formatCurrency(selectedRecipient.player.balance, currencySymbol, currencyLocale)} → ${formatCurrency(selectedRecipient.player.balance + amount, currencySymbol, currencyLocale)}`
                      : '—'}
                  </strong>
                </div>
              </>
            )}
          </div>

          {!fixedAmount && (
            <>
              <div className="pay-chip-row" aria-label="Quick add amounts">
                {quickChips.map((chipValue) => (
                  <button
                    key={chipValue}
                    type="button"
                    className="pay-chip tabular-nums"
                    disabled={submitting}
                    onClick={() => handleAddChip(chipValue)}
                  >
                    +{formatCurrency(chipValue, currencySymbol, currencyLocale)}
                  </button>
                ))}
              </div>

              <div className="pay-keypad" role="group" aria-label="Amount keypad">
                {KEYPAD_DIGITS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="pay-key tabular-nums"
                    disabled={submitting}
                    onClick={() => applyAmountKey(key)}
                  >
                    {key}
                  </button>
                ))}
                <button
                  type="button"
                  className="pay-key"
                  disabled={submitting || amountStr.length === 0}
                  onClick={() => applyAmountKey('Backspace')}
                  aria-label="Backspace"
                >
                  <Delete size={20} aria-hidden="true" />
                </button>
              </div>
            </>
          )}

          <div className="pay-status-slot" aria-live="polite">
            {!isBankerAuthorized ? (
              <div className="table-inline-alert" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>Only the current Banker can send Bank payouts.</span>
              </div>
            ) : error ? (
              <div className="table-inline-alert" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : isOverdraft ? (
              <div className="table-inline-alert" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>
                  Exceeds debt limit (
                  <span className="tabular-nums">
                    {formatCurrency(-negativeLimit, currencySymbol, currencyLocale)}
                  </span>
                  ) by{' '}
                  <span className="tabular-nums">
                    {formatCurrency(overdraftExcess, currencySymbol, currencyLocale)}
                  </span>
                  .
                </span>
              </div>
            ) : isBankInsufficient ? (
              <div className="table-inline-alert" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>
                  Exceeds Bank balance by{' '}
                  <span className="tabular-nums">
                    {formatCurrency(bankShortfall, currencySymbol, currencyLocale)}
                  </span>
                  .
                </span>
              </div>
            ) : remainingHeadroom !== null ? (
              <div className="table-inline-warning">
                <span>
                  Within debt limit (
                  <span className="tabular-nums">
                    {formatCurrency(remainingHeadroom, currencySymbol, currencyLocale)}
                  </span>{' '}
                  headroom left).
                </span>
              </div>
            ) : (
              <span className="text-muted">
                {mode === 'player_pay'
                  ? negativeLimit === 0
                    ? `Debt disabled (minimum ${formatCurrency(0, currencySymbol, currencyLocale)}).`
                    : `Debt limit: -${formatCurrency(negativeLimit, currencySymbol, currencyLocale)}`
                  : `Bank reserve: ${formatCurrency(bankBalance, currencySymbol, currencyLocale)}`}
              </span>
            )}
          </div>
        </div>

        <div className="pay-sheet-footer stack-sm">
          {!activePurchase && (
            <div className="pay-note-group stack-xs">
              <div className="pay-comment-chips" role="group" aria-label="Quick comment shortcuts">
                {noteShortcuts.map((preset) => {
                  const isActiveNote = note.trim().toLowerCase() === preset.toLowerCase();
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={
                        isActiveNote
                          ? 'pay-comment-chip pay-comment-chip--active'
                          : 'pay-comment-chip'
                      }
                      aria-pressed={isActiveNote}
                      disabled={submitting}
                      onClick={() => setNote(isActiveNote ? '' : preset)}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              {rentProperties.length > 0 && (
                <select
                  className="select"
                  aria-label="Property for this rent (optional)"
                  value={propertyId}
                  onChange={(event) => {
                    setError(null);
                    setPropertyId(event.target.value);
                  }}
                  disabled={submitting}
                >
                  <option value="">Which property? (optional)</option>
                  {rentProperties.map((property) => (
                    <option key={property.id} value={property.id}>
                      {[
                        property.name,
                        levelLabel(property.level),
                        hasDoubleRent(room, property.id) ? '2× rent' : '',
                        holdsCombo(room, property.id) ? 'combo' : '',
                        isMortgaged(room, property.id) ? 'mortgaged' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </option>
                  ))}
                </select>
              )}
              <input
                id="pay-note-input"
                aria-label="Note (optional)"
                type="text"
                className="input pay-note-input"
                maxLength={60}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={mode === 'bank_pay' ? 'Note (e.g. Dividend, Prize)' : 'Note (e.g. Rent, Tax)'}
                disabled={submitting}
              />
            </div>
          )}

          <button type="submit" className="btn btn-primary pay-submit-btn" disabled={!canSubmit}>
            <Send size={18} aria-hidden="true" />
            <span>
              {submitting
                ? 'Sending...'
                : activePurchase
                  ? !target
                    ? 'Choose a property'
                    : activePurchase.kind === 'buy'
                      ? `Buy ${target.name} for ${formattedAmount}`
                      : amount > 0
                        ? `Build ${levelLabel(buildLevel)} for ${formattedAmount}`
                        : 'Enter the cost'
                  : amount > 0 && selectedRecipient
                  ? mode === 'bank_pay'
                    ? `Send ${formattedAmount} to ${selectedRecipient.player?.name ?? selectedRecipient.label}`
                    : `Pay ${formattedAmount} to ${selectedRecipient.label}`
                  : 'Enter an amount'}
            </span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
