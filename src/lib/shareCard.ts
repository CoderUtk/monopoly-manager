import type { PlayerColorId, PropertyColor, RoomState } from '../types/game';
import { formatCurrency } from './format';
import { computeFinalStandings, computeRoomStats } from './stats';

const CARD_W = 1080;
const CARD_H = 1920;

const COLORS = {
  boardBg: '#f4e4d6',
  paper: '#fffaf5',
  ink: '#25100c',
  muted: '#6f4b41',
  crimson: '#8f1812',
  gold: '#f4cb30',
  barTrack: '#ead8c9',
  divider: '#d7c0ae',
  white: '#fffaf5',
};

const PLAYER_HEX: Record<PlayerColorId, string> = {
  red: '#dc2626',
  blue: '#2563eb',
  green: '#16a34a',
  yellow: '#ca8a04',
  orange: '#ea580c',
  purple: '#9333ea',
  pink: '#db2777',
  black: '#1f2937',
};

const PROPERTY_HEX: Record<PropertyColor, string> = {
  red: '#dc2626',
  green: '#15803d',
  blue: '#1d4ed8',
  orange: '#ea580c',
  white: '#6b7280',
};

interface DeedCardItem {
  headerColor: string;
  title: string;
  subtitle: string;
  angleDeg: number;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  weight: number,
  startPx: number,
  minPx: number,
  family: string
) {
  let px = startPx;
  while (px > minPx) {
    ctx.font = `${weight} ${px}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) {
      break;
    }
    px -= 2;
  }
  ctx.font = `${weight} ${px}px ${family}`;
  ctx.fillText(truncateText(ctx, text, maxWidth), x, y);
}

function drawBrandMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size / 40;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);

  roundRectPath(ctx, 6, 6, 31, 31, 3);
  ctx.fillStyle = COLORS.ink;
  ctx.fill();

  roundRectPath(ctx, 3, 3, 31, 31, 3);
  ctx.fillStyle = COLORS.boardBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();

  ctx.fillStyle = COLORS.crimson;
  ctx.fillRect(5, 5, 27, 8);

  ctx.fillStyle = COLORS.boardBg;
  for (const cx of [10, 15.5]) {
    ctx.beginPath();
    ctx.arc(cx, 9, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  roundRectPath(ctx, 7.5, 16.5, 22, 13, 1.5);
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
  ctx.lineWidth = 1.75;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();

  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(10.5, 21);
  ctx.lineTo(19.5, 21);
  ctx.moveTo(10.5, 25);
  ctx.lineTo(16, 25);
  ctx.stroke();

  ctx.fillStyle = COLORS.crimson;
  ctx.beginPath();
  ctx.moveTo(22, 19.5);
  ctx.lineTo(27, 23);
  ctx.lineTo(22, 26.5);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawDeedCard(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  card: DeedCardItem
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((card.angleDeg * Math.PI) / 180);

  const x = -w / 2;
  const y = -h / 2;

  roundRectPath(ctx, x + 6, y + 6, w, h, 18);
  ctx.fillStyle = COLORS.ink;
  ctx.fill();

  ctx.save();
  roundRectPath(ctx, x, y, w, h, 18);
  ctx.fillStyle = COLORS.paper;
  ctx.fill();
  ctx.clip();

  ctx.fillStyle = card.headerColor;
  ctx.fillRect(x, y, w, 34);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x, y + 34, w, 4);
  ctx.restore();

  roundRectPath(ctx, x, y, w, h, 18);
  ctx.lineWidth = 4;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.ink;
  ctx.font = '700 30px "Golos Text", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, card.title, w - 28), 0, y + 92);

  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 24px "Golos Text", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, card.subtitle, w - 28), 0, y + 134);

  ctx.restore();
}

function buildDeedCards(
  room: RoomState,
  winnerId: string | undefined,
  fmt: (v: number) => string
): DeedCardItem[] {
  const cards: DeedCardItem[] = [];
  if (winnerId && room.meta.trackProperties) {
    const owned = Object.values(room.properties ?? {})
      .filter((p) => p.ownerId === winnerId)
      .sort((a, b) => b.price + b.buildingSpend - (a.price + a.buildingSpend))
      .slice(0, 3);

    for (const prop of owned) {
      const buildingTag =
        prop.level === 4 ? '★ Hotel' : prop.level > 0 ? `Houses ×${prop.level}` : fmt(prop.price);
      cards.push({
        headerColor: prop.color ? PROPERTY_HEX[prop.color] : COLORS.crimson,
        title: prop.name,
        subtitle: buildingTag,
        angleDeg: 0,
      });
    }
  }

  if (winnerId) {
    const { personal, banker } = computeRoomStats(room, winnerId);
    const fallbacks: Omit<DeedCardItem, 'angleDeg'>[] = [
      {
        headerColor: '#16a34a',
        title: 'Pass Start',
        subtitle: `${personal.passStartLaps} ${personal.passStartLaps === 1 ? 'Lap' : 'Laps'} · +${fmt(personal.passStartEarned)}`,
      },
      {
        headerColor: '#2563eb',
        title: 'Earned Cash',
        subtitle: fmt(personal.earned),
      },
      {
        headerColor: '#ca8a04',
        title: 'Bank Vault',
        subtitle: fmt(banker.bankBalance),
      },
    ];
    for (const fallback of fallbacks) {
      if (cards.length >= 3) break;
      cards.push({ ...fallback, angleDeg: 0 });
    }
  }

  const angles = [-4.5, 0, 4.5];
  return cards.slice(0, 3).map((c, idx) => ({ ...c, angleDeg: angles[idx] ?? 0 }));
}

/**
 * Render a 1080x1920 9:16 PNG share card summarizing the finished game cleanly for Instagram Stories.
 */
export async function renderShareCardBlob(room: RoomState): Promise<Blob> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    await Promise.allSettled([
      document.fonts.load('800 42px "Big Shoulders Display"'),
      document.fonts.load('600 24px "Golos Text"'),
      document.fonts.ready,
    ]);
  }

  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image canvas.');
  }

  const { currencySymbol, currencyLocale, endedAt, createdAt, code, includeAssetValues } = room.meta;
  const fmt = (value: number) => formatCurrency(value, currencySymbol, currencyLocale);
  const standings = computeFinalStandings(room);
  const winners = standings.filter((s) => s.rank === 1 && s.player.status === 'active');
  const headline = winners[0] ?? standings[0];
  const winnerStats = headline ? computeRoomStats(room, headline.player.id) : null;

  let activeTxCount = 0;
  let totalTurnover = 0;
  for (const tx of Object.values(room.transactions ?? {})) {
    if (!tx.undone && tx.type !== 'undo' && tx.type !== 'end_game' && tx.type !== 'reopen_game') {
      activeTxCount += 1;
      if (tx.amount > 0) {
        totalTurnover += tx.amount;
      }
    }
  }

  // Board background & crisp outer border
  ctx.fillStyle = COLORS.boardBg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Top crimson ribbon (Style 1)
  ctx.fillStyle = COLORS.crimson;
  ctx.fillRect(0, 0, CARD_W, 122);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(0, 122, CARD_W, 5);

  ctx.fillStyle = COLORS.white;
  ctx.textAlign = 'left';
  drawFittedText(
    ctx,
    'FINAL TABLE SETTLEMENT',
    54,
    78,
    CARD_W - 355 - 54 - 24,
    800,
    42,
    24,
    '"Big Shoulders Display", Impact, sans-serif'
  );

  roundRectPath(ctx, CARD_W - 355, 34, 300, 56, 12);
  ctx.fillStyle = 'rgba(37, 16, 12, 0.34)';
  ctx.fill();
  ctx.fillStyle = COLORS.white;
  ctx.textAlign = 'center';
  ctx.font = '700 24px "Golos Text", system-ui, sans-serif';
  ctx.fillText(`#${code} · ${standings.length}P`, CARD_W - 205, 71);

  // Fanned Title Deed Cards behind the Winner card
  const deeds = buildDeedCards(room, headline?.player.id, fmt);
  const centers = [215, 540, 865];
  deeds.forEach((card, i) => {
    drawDeedCard(ctx, centers[i] ?? 540, 268, 294, 178, card);
  });

  // Winner Hero Card (overlapping cleanly)
  const heroX = 54;
  const heroY = 342;
  const heroW = CARD_W - 108;
  const heroH = 312;

  roundRectPath(ctx, heroX + 12, heroY + 12, heroW, heroH, 26);
  ctx.fillStyle = COLORS.ink;
  ctx.fill();

  roundRectPath(ctx, heroX, heroY, heroW, heroH, 26);
  ctx.fillStyle = COLORS.paper;
  ctx.fill();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();

  const winnerDotHex =
    headline?.player.color ? PLAYER_HEX[headline.player.color] : COLORS.crimson;
  ctx.fillStyle = winnerDotHex;
  ctx.beginPath();
  ctx.arc(heroX + 52, heroY + 56, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.crimson;
  ctx.font = '700 26px "Golos Text", system-ui, sans-serif';
  ctx.fillText(winners.length > 1 ? 'CO-CHAMPIONS' : 'TABLE CHAMPION', heroX + 80, heroY + 65);

  roundRectPath(ctx, heroX + heroW - 186, heroY + 32, 152, 48, 12);
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.ink;
  ctx.font = '700 24px "Golos Text", system-ui, sans-serif';
  ctx.fillText(`#1 OF ${standings.length}`, heroX + heroW - 110, heroY + 64);

  const winnerLabel =
    winners.length > 1
      ? winners.map((w) => w.player.name).join(' & ')
      : headline?.player.name ?? 'Winner';

  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.ink;
  ctx.font = '800 84px "Big Shoulders Display", Impact, sans-serif';
  ctx.fillText(truncateText(ctx, winnerLabel.toUpperCase(), heroW - 390), heroX + 36, heroY + 166);

  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.crimson;
  ctx.font = '800 82px "Big Shoulders Display", Impact, sans-serif';
  ctx.fillText(headline ? fmt(headline.netWorth) : fmt(0), heroX + heroW - 36, heroY + 166);

  ctx.strokeStyle = COLORS.divider;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(heroX + 34, heroY + 210);
  ctx.lineTo(heroX + heroW - 34, heroY + 210);
  ctx.stroke();

  if (headline) {
    const breakdownParts = [`Cash ${fmt(headline.cashBalance)}`];
    if (headline.activeMortgagePayoff > 0) {
      breakdownParts.push(`Mortgages -${fmt(headline.activeMortgagePayoff)}`);
    }
    if (includeAssetValues || room.meta.trackProperties) {
      breakdownParts.push(`Props +${fmt(headline.propertyValue + headline.buildingValue)}`);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.muted;
    ctx.font = '600 26px "Golos Text", system-ui, sans-serif';
    ctx.fillText(
      truncateText(ctx, breakdownParts.join('  ·  '), heroW - 72),
      heroX + 36,
      heroY + 264
    );
  }

  // Standings Bar-Race Panel
  const podX = 54;
  const podY = 690;
  const podW = CARD_W - 108;
  const rowCount = Math.max(1, standings.length);
  const rowH = 92;
  const podH = 88 + rowCount * rowH;

  roundRectPath(ctx, podX + 8, podY + 8, podW, podH, 24);
  ctx.fillStyle = COLORS.ink;
  ctx.fill();
  roundRectPath(ctx, podX, podY, podW, podH, 24);
  ctx.fillStyle = COLORS.paper;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.ink;
  ctx.font = '800 34px "Big Shoulders Display", Impact, sans-serif';
  ctx.fillText('FINAL STANDINGS', podX + 32, podY + 52);

  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 22px "Golos Text", system-ui, sans-serif';
  ctx.fillText('NET WORTH', podX + podW - 32, podY + 50);

  const maxScore = Math.max(1, ...standings.map((s) => Math.max(0, s.netWorth)));

  standings.forEach((entry, idx) => {
    const ry = podY + 78 + idx * rowH;
    const isBankrupt = entry.player.status === 'bankrupt';
    const barColor = isBankrupt
      ? COLORS.crimson
      : entry.player.color
        ? PLAYER_HEX[entry.player.color]
        : COLORS.ink;
    const pct = isBankrupt ? 0.08 : Math.max(0.08, Math.max(0, entry.netWorth) / maxScore);

    ctx.textAlign = 'left';
    ctx.fillStyle = isBankrupt ? COLORS.crimson : COLORS.ink;
    ctx.font = '700 28px "Golos Text", system-ui, sans-serif';
    ctx.fillText(
      truncateText(ctx, `#${entry.rank}  ${entry.player.name}`, podW - 320),
      podX + 32,
      ry + 32
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = isBankrupt ? COLORS.crimson : COLORS.ink;
    ctx.font = '700 28px "Golos Text", system-ui, sans-serif';
    ctx.fillText(
      isBankrupt ? 'BANKRUPT' : fmt(entry.netWorth),
      podX + podW - 32,
      ry + 32
    );

    roundRectPath(ctx, podX + 32, ry + 48, podW - 64, 22, 11);
    ctx.fillStyle = COLORS.barTrack;
    ctx.fill();

    roundRectPath(
      ctx,
      podX + 32,
      ry + 48,
      Math.max(24, (podW - 64) * pct),
      22,
      11
    );
    ctx.fillStyle = barColor;
    ctx.fill();
  });

  // Expanded 6-stat Match Highlights Grid (fills down to crimson footer cleanly)
  const endRef = typeof endedAt === 'number' ? endedAt : Date.now();
  const mins = Math.max(1, Math.round((endRef - createdAt) / 60000));
  const ownedDeedCount = headline
    ? Object.values(room.properties ?? {}).filter((p) => p.ownerId === headline.player.id).length
    : 0;

  const lapsCount = winnerStats?.personal.passStartLaps ?? 0;
  const statTiles = [
    {
      label: 'PASS START',
      value: `${lapsCount} ${lapsCount === 1 ? 'Lap' : 'Laps'}`,
      sub: winnerStats ? `+${fmt(winnerStats.personal.passStartEarned)}` : fmt(0),
    },
    {
      label: 'PAID WINNER MOST',
      value: winnerStats?.personal.paidMeMost
        ? winnerStats.personal.paidMeMost.name
        : '—',
      sub: winnerStats?.personal.paidMeMost
        ? fmt(winnerStats.personal.paidMeMost.amount)
        : 'No rival transfers',
    },
    {
      label: 'TABLE TURNOVER',
      value: fmt(totalTurnover),
      sub: `${activeTxCount} ${activeTxCount === 1 ? 'move' : 'moves'}`,
    },
    {
      label: 'WINNER EARNED',
      value: winnerStats ? fmt(winnerStats.personal.earned) : fmt(0),
      sub: winnerStats ? `Spent ${fmt(winnerStats.personal.spent)}` : fmt(0),
    },
    {
      label: room.meta.trackProperties ? 'WINNER DEEDS' : 'MORTGAGES',
      value: room.meta.trackProperties
        ? `${ownedDeedCount} ${ownedDeedCount === 1 ? 'Deed' : 'Deeds'}`
        : `${winnerStats?.banker.activeMortgageCount ?? 0} Active`,
      sub: room.meta.trackProperties
        ? `Props +${fmt((headline?.propertyValue ?? 0) + (headline?.buildingValue ?? 0))}`
        : `Debt ${fmt(winnerStats?.banker.activeMortgagePayoff ?? 0)}`,
    },
    {
      label: 'BANK VAULT & TIME',
      value: `${mins} min`,
      sub: `Bank ${fmt(room.meta.bankBalance)}`,
    },
  ];

  const gridTop = podY + podH + 34;
  const gridBottom = 1710;
  const tileGap = 20;
  const tileW = (CARD_W - 108 - tileGap * 2) / 3;
  const tileH = Math.min(310, (gridBottom - gridTop - tileGap) / 2);

  statTiles.forEach((tile, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const tx = 54 + col * (tileW + tileGap);
    const ty = gridTop + row * (tileH + tileGap);

    roundRectPath(ctx, tx + 6, ty + 6, tileW, tileH, 20);
    ctx.fillStyle = COLORS.ink;
    ctx.fill();
    roundRectPath(ctx, tx, ty, tileW, tileH, 20);
    ctx.fillStyle = COLORS.paper;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = COLORS.ink;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.crimson;
    ctx.font = '700 21px "Golos Text", system-ui, sans-serif';
    ctx.fillText(tile.label, tx + 22, ty + 48);

    ctx.fillStyle = COLORS.ink;
    ctx.font = '800 46px "Big Shoulders Display", Impact, sans-serif';
    ctx.fillText(truncateText(ctx, tile.value, tileW - 44), tx + 22, ty + 118);

    ctx.fillStyle = COLORS.muted;
    ctx.font = '600 23px "Golos Text", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, tile.sub, tileW - 44), tx + 22, ty + tileH - 34);
  });

  // Image 3 Style Crimson Footer with BrandMark + App Name
  const footY = 1742;
  ctx.fillStyle = COLORS.crimson;
  ctx.fillRect(0, footY, CARD_W, CARD_H - footY);
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(0, footY, CARD_W, 5);

  drawBrandMark(ctx, 54, footY + 46, 86);

  const footerTextMaxW = CARD_W - 246 - 162 - 28;
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.white;
  drawFittedText(
    ctx,
    'MONOPOLY & BUSINESS MANAGER',
    162,
    footY + 86,
    footerTextMaxW,
    800,
    42,
    24,
    '"Big Shoulders Display", Impact, sans-serif'
  );

  ctx.fillStyle = '#f2e2d5';
  drawFittedText(
    ctx,
    'Live Table Bank  ·  Cash & Mortgages',
    162,
    footY + 122,
    footerTextMaxW,
    600,
    23,
    18,
    '"Golos Text", system-ui, sans-serif'
  );

  const dateStr = new Date(endRef).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  roundRectPath(ctx, CARD_W - 246, footY + 56, 192, 62, 14);
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.ink;
  ctx.font = '700 22px "Golos Text", system-ui, sans-serif';
  ctx.fillText(dateStr, CARD_W - 150, footY + 95);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not export share image.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}
