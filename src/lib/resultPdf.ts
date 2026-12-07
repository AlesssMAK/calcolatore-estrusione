import type {
  CalculatorMode,
  ScheduleResult,
  ScheduledOrder,
  ScheduledSizeDetail,
} from '../types';
import {
  formatDateTime,
  formatDayParts,
  formatDuration,
  formatLength,
  formatShortDateTime,
} from '../utils/format';
import {
  sizeParts,
  splitParts,
  stopsBetweenSizes,
  type SplitPart,
} from '../utils/splitParts';
import { calculateTotalProfiles, orderSizeList } from '../utils/calculator';
import { resultStops } from '../utils/lineStops';
import { pauseColorHex } from './pauseReasons';

// A translate function (react-i18next's `t`), narrowed to what we use here.
type T = (key: string, opts?: Record<string, unknown>) => string;

interface BuildOpts {
  mode: CalculatorMode;
  lang: string;
  units: { day: string; hour: string; minute: string };
  t: T;
  /** Active company name, printed under the title (branding for the recipient). */
  companyName?: string;
  /** Only what's left to make: finished orders and sizes are left out, an
   *  order in production shows what's produced and what remains. */
  remainingOnly?: boolean;
}

type RGB = [number, number, number];
const hexToRgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const INK: RGB = [24, 24, 27];
const SOFT: RGB = [113, 113, 122];
const BRAND: RGB = [200, 16, 46];
const CARD_BG: RGB = [250, 250, 250];
const CARD_BORDER: RGB = [228, 228, 231];
const AMBER_BG: RGB = [255, 251, 235];
const AMBER_BORDER: RGB = [253, 224, 156];
const AMBER_INK: RGB = [180, 120, 20];
const SIZE_BG: RGB = [252, 244, 246];

function sizeSuffix(row: ScheduledOrder): string | null {
  if (row.order.useTotalLength) return null;
  const sizes = row.order.sizes ?? [];
  if (sizes.length !== 1) return null;
  const sheets = sizes[0]?.sheets;
  const length = sizes[0]?.length;
  if (!sheets || !length) return null;
  return `${sheets}×${length}`;
}

function isRowDone(row: ScheduledOrder): boolean {
  return (
    row.completed === true ||
    (row.productionMinutes >= 0.5 && row.remainingMinutes < 0.5)
  );
}

const isSizeDone = (sd: ScheduledSizeDetail): boolean =>
  sd.productionMinutes >= 0.5 && sd.remainingMinutes < 0.5;

/** Is anything of the result already made (a finished order or size, or an
 *  order part-way)? Then a PDF of only what's left differs from the full one. */
export function hasProgress(result: ScheduleResult): boolean {
  return result.rows.some(
    (r) =>
      isRowDone(r) ||
      r.remainingMinutes < r.productionMinutes - 0.5 ||
      (r.sizeDetails ?? []).some(isSizeDone),
  );
}

// --- Card model: one order flattened into the same fields the mobile card shows.
interface Sub {
  header: string;
  right: string;
  rows: [string, string][];
  /** A stop falls inside this size: its parts. */
  segTitle?: string;
  parts?: Part[];
}
interface Part {
  left: string;
  right: string;
  dates: string;
  qty: string;
}
interface CardModel {
  headerLeft: string;
  done: boolean;
  headerRight: string;
  rows: [string, string][];
  segTitle?: string;
  parts?: Part[];
  sizes?: Sub[];
  /** The pause after this order (closing its block), drawn as a strip below. */
  pause?: { label: string; when?: string; hex: string };
  /** Only the pause strip (a finished order's pause still ahead). */
  pauseOnly?: boolean;
}

/**
 * Render the results into a crisp, vector PDF laid out as CARDS — the same
 * shape as the app's mobile/tablet result view (one card per order, with size
 * and multi-day-part sub-cards) rather than a dense table. Text stays vector
 * (sharp at any zoom, tiny file) unlike an image screenshot. jsPDF is loaded on
 * demand so it stays out of the main bundle. Standard PDF fonts (Helvetica)
 * cover it/en/es; no emoji (they don't render in the core fonts).
 */
export async function buildResultPdfBlob(
  result: ScheduleResult,
  opts: BuildOpts,
): Promise<Blob> {
  const { mode, lang, units, t, companyName, remainingOnly = false } = opts;
  const isProfiles = mode === 'profiles';
  const dur = (min: number) => formatDuration(min, units);

  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentW = pageW - margin * 2;
  let y = margin;

  const setFill = (c: RGB) => doc.setFillColor(c[0], c[1], c[2]);
  const setText = (c: RGB) => doc.setTextColor(c[0], c[1], c[2]);
  const setDraw = (c: RGB) => doc.setDrawColor(c[0], c[1], c[2]);
  const ensure = (h: number) => {
    if (y + h > pageH - margin) {
      doc.addPage();
      y = margin;
    }
  };
  // Truncate a string to fit `w` mm at the current font, adding an ellipsis.
  const fit = (s: string, w: number): string => {
    if (doc.getTextWidth(s) <= w) return s;
    let out = s;
    while (out.length > 1 && doc.getTextWidth(out + '…') > w) {
      out = out.slice(0, -1);
    }
    return out + '…';
  };

  const timePerItem = (row: ScheduledOrder): string | undefined => {
    const items = calculateTotalProfiles(row.order);
    return items && items > 0 && row.productionMinutes > 0
      ? dur(row.productionMinutes / items)
      : undefined;
  };

  // --- Header -------------------------------------------------------------
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  setText(INK);
  doc.text(t('results.title'), margin, y + 3);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  setText(SOFT);
  doc.text(formatDateTime(new Date(), lang), pageW - margin, y, {
    align: 'right',
  });
  y += 9;
  if (result.productName) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    setText(BRAND);
    doc.text(fit(result.productName, contentW), margin, y);
    y += 6;
  }
  if (companyName) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    setText(SOFT);
    doc.text(companyName, margin, y);
    y += 5;
  }
  if (remainingOnly) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    setText(AMBER_INK);
    doc.text(t('results.pdfRemaining'), margin, y);
    y += 5;
  }
  y += 3;

  // --- Summary tiles ------------------------------------------------------
  const tiles: { label: string; value: string; accent?: boolean; note?: string[] }[] = [
    {
      label: t('results.totalProduction'),
      value: dur(result.totalProductionMinutes),
      accent: true,
    },
  ];
  // When the line stands still in it (the pauses are part of the work): the
  // first few, then how many more.
  const STOPS_SHOWN = 4;
  const stopAt = (d: Date) => {
    const p = formatDayParts(d, lang, true);
    return `${p.day} ${p.date} ${p.time}`;
  };
  const stops = resultStops(result);
  const stopLines = stops.slice(0, STOPS_SHOWN).map(
    (st) =>
      `${t('results.lineStops.stops')} ${stopAt(st.start)} – ${t('results.lineStops.resumes').toLowerCase()} ${stopAt(st.end)}`,
  );
  if (stops.length > STOPS_SHOWN) {
    stopLines.push(
      t('results.lineStops.more', { count: stops.length - STOPS_SHOWN }).replace(/^▸\s*/, ''),
    );
  }
  tiles.push({
    label: t('results.totalDuration'),
    value: dur(result.totalDurationMinutes),
    note: stopLines.length > 0 ? stopLines : undefined,
  });
  tiles.push({
    label: t('results.endAt'),
    value: formatDateTime(result.endAt, lang),
    accent: true,
  });
  if (isProfiles && result.totalPackages !== undefined) {
    tiles.push({
      label: t('results.totalPackages'),
      value: String(result.totalPackages),
      accent: true,
    });
  }
  const tileGap = 4;
  const tileW = (contentW - tileGap) / 2;
  for (let i = 0; i < tiles.length; i += 2) {
    // A row with a note under a value is taller (a line each).
    const noteLines = Math.max(0, ...tiles.slice(i, i + 2).map((x) => x.note?.length ?? 0));
    const tileH = noteLines > 0 ? 15.5 + noteLines * 3.4 : 15;
    ensure(tileH + 2);
    for (let c = 0; c < 2 && i + c < tiles.length; c++) {
      const tile = tiles[i + c]!;
      const tx = margin + c * (tileW + tileGap);
      setFill(tile.accent ? SIZE_BG : CARD_BG);
      setDraw(tile.accent ? AMBER_BORDER : CARD_BORDER);
      setDraw(tile.accent ? [246, 200, 208] : CARD_BORDER);
      doc.roundedRect(tx, y, tileW, tileH, 2, 2, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      setText(SOFT);
      doc.text(fit(tile.label.toUpperCase(), tileW - 6), tx + 3, y + 5.5);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      setText(tile.accent ? BRAND : INK);
      doc.text(fit(tile.value, tileW - 6), tx + 3, y + 11.5);
      if (tile.note) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        setText(SOFT);
        tile.note.forEach((line, k) => {
          doc.text(fit(line, tileW - 6), tx + 3, y + 16 + k * 3.4);
        });
      }
    }
    y += tileH + tileGap;
  }
  y += 2;

  // --- Breakdown heading --------------------------------------------------
  ensure(8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  setText(SOFT);
  doc.text(t('results.breakdown').toUpperCase(), margin, y + 2);
  y += 6;

  // What's made / left of an order or size part-way through ("only what's
  // left"); nothing while none of it is made.
  const progressRows = (
    produced: number | undefined,
    total: number | undefined,
    remaining: number | undefined,
    unit = '',
  ): [string, string][] =>
    produced === undefined || produced <= 0
      ? []
      : [
          [t('results.produced'), `${produced}${total !== undefined ? ` / ${total}` : ''}${unit}`],
          [t('results.remaining'), `${remaining ?? Math.max(0, (total ?? 0) - produced)}${unit}`],
        ];
  const rowProgress = (row: ScheduledOrder): [string, string][] => {
    if (row.order.useTotalLength) {
      const m = (v: number | undefined) =>
        v === undefined ? undefined : Number(formatLength(v));
      return progressRows(
        m(row.producedLengthM),
        m(row.totalLengthM),
        m(row.remainingLengthM),
        ' m',
      );
    }
    return isProfiles
      ? progressRows(row.producedProfiles, row.totalProfiles, row.remainingProfiles)
      : progressRows(row.producedSheets, row.totalSheets, row.remainingSheets);
  };

  // --- Build card models --------------------------------------------------
  const pauseOf = (row: ScheduledOrder): CardModel['pause'] => {
    const reason = row.order.gapReason;
    return {
      label: `${reason?.name ?? t('results.pause')} · ${dur(row.gapAfterMin)}`,
      when:
        row.gapStart && row.gapEnd
          ? `${formatShortDateTime(row.gapStart, lang)} – ${formatShortDateTime(row.gapEnd, lang)}`
          : undefined,
      hex: pauseColorHex(reason?.color ?? 'grey'),
    };
  };
  // Each part of something split over stops: when it starts / stops, what it
  // makes, what's still to make.
  const unitLower = (
    isProfiles ? t('results.col.profiles') : t('results.col.sheets')
  ).toLowerCase();
  const qty = (m: number, n?: number) =>
    `${formatLength(m)} m` + (n != null ? ` · ${n} ${unitLower}` : '');
  const when = (d: Date) => {
    const p = formatDayParts(d, lang, true);
    return `${p.day} ${p.date} ${p.time}`;
  };
  const partsOf = (split: SplitPart[]): Part[] =>
    split.map((p, k) => {
      const first = k === 0;
      const last = k === split.length - 1;
      const sizes =
        p.sizes && p.sizes.length > 0
          ? ` (${p.sizes.map((x) => `${x.pieces} × ${x.length}`).join(', ')})`
          : '';
      return {
        left: t('results.part', { n: k + 1 }),
        right: dur(p.minutes),
        // "Riparte lun 14.12 10:00 – Fine lun 14.12 21:40" (no arrow: not in
        // the PDF font)
        dates:
          `${t(first ? 'results.split.start' : 'results.split.resumes')} ${when(p.start)} – ` +
          `${t(last ? 'results.split.end' : 'results.split.stops')} ${when(p.end)}`,
        qty: first
          ? `${t('results.split.made')}: ${qty(p.metersM, p.pieces)}${sizes}`
          : `${t('results.split.left')}: ${qty(p.leftM, p.leftPieces)}` +
            (last ? sizes : ` · ${t('results.split.made')}: ${qty(p.metersM, p.pieces)}${sizes}`),
      };
    });

  const now = Date.now();
  const cards: CardModel[] = result.rows.flatMap((row, idx): CardModel[] => {
    const done = isRowDone(row);
    if (remainingOnly && done) {
      // A finished order is left out — its pause too, unless it's still ahead.
      return row.gapAfterMin > 0 && (row.gapEnd?.getTime() ?? 0) > now
        ? [{ headerLeft: '', done, headerRight: '', rows: [], pause: pauseOf(row), pauseOnly: true }]
        : [];
    }
    const multiSize = !!row.sizeDetails && row.sizeDetails.length > 1;
    const suffix = sizeSuffix(row);
    const rows: [string, string][] = [];
    if (isProfiles) {
      rows.push([
        t('results.col.profiles'),
        String(calculateTotalProfiles(row.order) ?? '—'),
      ]);
    }
    rows.push([
      t('results.col.meters'),
      `${formatLength(row.totalLengthM)} m${suffix ? ` (${suffix})` : ''}`,
    ]);
    rows.push([t('results.col.speed'), String(row.speedMPerMin ?? '—')]);
    const per = timePerItem(row);
    if (per !== undefined) {
      rows.push([
        t(isProfiles ? 'results.timePerItem.profiles' : 'results.timePerItem.sheets'),
        per,
      ]);
    }
    if (isProfiles) {
      rows.push([
        t('results.col.packages'),
        row.packages != null ? String(row.packages) : '—',
      ]);
    }
    // (a multi-size order shows it per size)
    if (remainingOnly && !multiSize) rows.push(...rowProgress(row));
    rows.push([t('results.col.start'), formatShortDateTime(row.start, lang)]);
    rows.push([t('results.col.end'), formatShortDateTime(row.end, lang)]);

    const orderNumber = row.order.orderNumber?.trim();
    const model: CardModel = {
      headerLeft:
        `#${idx + 1}` +
        (orderNumber ? `  ${t('orders.orderNumberShort')} ${orderNumber}` : '') +
        (row.order.productName ? `  ${row.order.productName}` : ''),
      done,
      headerRight: dur(row.remainingMinutes),
      rows,
    };

    if (row.gapAfterMin > 0) model.pause = pauseOf(row);

    // Split over stops: an order of one size in its card; of several, in the
    // size the stop falls in (or a line on the size it falls after).
    const split = multiSize ? null : splitParts(row, mode);
    if (split) {
      model.segTitle = t('results.splitParts', { n: split.length });
      model.parts = partsOf(split);
    }
    const stopsAfter = stopsBetweenSizes(row);

    if (row.sizeDetails && multiSize) {
      model.sizes = row.sizeDetails.flatMap((sd, sIdx) => {
        if (remainingOnly && isSizeDone(sd)) return [];
        const sRows: [string, string][] = [
          [
            isProfiles ? t('results.col.profiles') : t('results.col.sheets'),
            `${sd.sheets} × ${sd.length} mm`,
          ],
          [t('results.col.meters'), `${formatLength(sd.metersM)} m`],
        ];
        if (isProfiles && sd.packages !== undefined) {
          sRows.push([
            t('results.col.packages'),
            `${sd.packages}${sd.perPackage !== undefined ? ` (× ${sd.perPackage})` : ''}`,
          ]);
        }
        if (remainingOnly) {
          sRows.push(
            ...(isProfiles
              ? progressRows(sd.producedProfiles, sd.sheets, sd.remainingProfiles)
              : progressRows(sd.producedSheetsAtSize, sd.sheets, sd.remainingSheetsAtSize)),
          );
        }
        sRows.push([t('results.col.start'), formatShortDateTime(sd.start, lang)]);
        sRows.push([t('results.col.end'), formatShortDateTime(sd.end, lang)]);
        // The stop after it, before the order's next size.
        if ((sd.gapAfterMin ?? 0) > 0) {
          const reason = row.order.sizes?.[sIdx]?.gapReason;
          sRows.push([
            reason?.name ?? t('results.sizePause'),
            `${dur(sd.gapAfterMin ?? 0)}${
              sd.gapStart && sd.gapEnd
                ? ` · ${formatShortDateTime(sd.gapStart, lang)} – ${formatShortDateTime(sd.gapEnd, lang)}`
                : ''
            }`,
          ]);
        }
        // The order stopping right after it, before its next size.
        const stop = stopsAfter.get(sIdx);
        if (stop) {
          sRows.push([
            t('results.split.idle', {
              time: dur((stop.end.getTime() - stop.start.getTime()) / 60_000),
            }),
            `${when(stop.start)} – ${when(stop.end)}`,
          ]);
        }
        const own = sizeParts(row, sIdx, mode);
        return [
          {
            header: `» #${idx + 1}.${sIdx + 1}`,
            right: dur(sd.remainingMinutes),
            rows: sRows,
            ...(own
              ? { segTitle: t('results.splitParts', { n: own.length }), parts: partsOf(own) }
              : {}),
          },
        ];
      });
    } else if (done) {
      // A completed order no longer carries its per-size schedule — its sizes
      // as entered.
      const sizes = orderSizeList(row.order);
      if (sizes.length > 1) {
        model.sizes = sizes.map((s, sIdx) => ({
          header: `» #${idx + 1}.${sIdx + 1}`,
          right: '',
          rows: [
            [
              isProfiles ? t('results.col.profiles') : t('results.col.sheets'),
              `${s.sheets} × ${s.length} mm`,
            ],
            [t('results.col.meters'), `${formatLength(s.metersM)} m`],
          ],
        }));
      }
    }
    return [model];
  });

  // --- Measure + draw one card -------------------------------------------
  const PAD = 4;
  const ROW_H = 5;
  const ROW_SM = 4.4;
  const HEADER_H = 7.5;
  const labelW = 32;
  const doneTxt = t('results.completed');

  // The box of the parts: a title, then 13 mm a part.
  const partsBoxH = (n: number) => 6 + n * 13 + 1;
  // A size sub-card: header + rows + pad (+ its parts box).
  const subH = (s: Sub) =>
    5.5 + s.rows.length * ROW_SM + 2 + (s.parts ? partsBoxH(s.parts.length) + 1.5 : 0);

  const cardHeight = (m: CardModel): number => {
    let h = PAD * 2 + HEADER_H;
    h += m.rows.length * ROW_H;
    if (m.parts) {
      h += 6 + 3; // title + inner padding
      h += m.parts.length * 13;
    }
    if (m.sizes) {
      for (const s of m.sizes) h += 2 + subH(s) + 2; // gap + card + pad
    }
    return h;
  };

  const drawParts = (boxX: number, boxW: number, top: number, title: string, parts: Part[]) => {
    setFill(AMBER_BG);
    setDraw(AMBER_BORDER);
    doc.roundedRect(boxX, top, boxW, partsBoxH(parts.length), 1.5, 1.5, 'FD');
    let py = top + 4.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setText(AMBER_INK);
    doc.text(title, boxX + 2.5, py);
    py += 3;
    parts.forEach((p) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      setText(AMBER_INK);
      doc.text(p.left, boxX + 3, py + 3);
      doc.setFont('helvetica', 'normal');
      setText(SOFT);
      doc.text(p.right, boxX + boxW - 3, py + 3, { align: 'right' });
      doc.text(fit(p.dates, boxW - 6), boxX + 3, py + 6.6);
      doc.setFont('helvetica', 'bold');
      setText(INK);
      doc.text(fit(p.qty, boxW - 6), boxX + 3, py + 10);
      py += 13;
    });
  };

  const drawCard = (m: CardModel) => {
    if (m.pauseOnly) {
      if (m.pause) drawPause(m.pause);
      return;
    }
    const h = cardHeight(m);
    ensure(h + 4);
    const x = margin;
    // Card background.
    setFill(CARD_BG);
    setDraw(CARD_BORDER);
    doc.roundedRect(x, y, contentW, h, 2.5, 2.5, 'FD');
    let cy = y + PAD;

    // Header: "#N  Product"  ......  remaining time (right).
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    setText(INK);
    const rightTxt = m.headerRight;
    doc.setFontSize(10.5);
    const rightW = doc.getTextWidth(rightTxt) + 2;
    let leftMax = contentW - PAD * 2 - rightW;
    if (m.done) leftMax -= doc.getTextWidth(`  (${doneTxt})`) + 2;
    doc.setTextColor(BRAND[0], BRAND[1], BRAND[2]);
    const hx = x + PAD;
    doc.text(fit(m.headerLeft, Math.max(20, leftMax)), hx, cy + 5);
    if (m.done) {
      const lw = doc.getTextWidth(fit(m.headerLeft, Math.max(20, leftMax)));
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(22, 163, 74);
      doc.text(`(${doneTxt})`, hx + lw + 2, cy + 5);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(BRAND[0], BRAND[1], BRAND[2]);
    doc.text(rightTxt, x + contentW - PAD, cy + 5, { align: 'right' });
    cy += HEADER_H;

    // dl rows.
    for (const [label, value] of m.rows) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      setText(SOFT);
      doc.text(label, x + PAD, cy + 3.4);
      doc.setFont('helvetica', 'bold');
      setText(INK);
      doc.text(fit(value, contentW - PAD * 2 - labelW), x + PAD + labelW, cy + 3.4);
      cy += ROW_H;
    }

    // Segments box.
    if (m.parts && m.segTitle) {
      drawParts(x + PAD, contentW - PAD * 2, cy, m.segTitle, m.parts);
      cy += partsBoxH(m.parts.length) + 1;
    }

    // Size sub-cards.
    if (m.sizes) {
      for (const s of m.sizes) {
        cy += 2;
        const boxX = x + PAD;
        const boxW = contentW - PAD * 2;
        const boxH = subH(s);
        setFill(SIZE_BG);
        setDraw([246, 200, 208]);
        doc.roundedRect(boxX, cy, boxW, boxH, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        setText(BRAND);
        doc.text(s.header, boxX + 3, cy + 4.5);
        setText(INK);
        doc.text(s.right, boxX + boxW - 3, cy + 4.5, { align: 'right' });
        let sy = cy + 8;
        for (const [label, value] of s.rows) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          setText(SOFT);
          doc.text(label, boxX + 3, sy);
          doc.setFont('helvetica', 'bold');
          setText(INK);
          doc.text(fit(value, boxW - 6 - labelW), boxX + 3 + labelW, sy);
          sy += ROW_SM;
        }
        if (s.parts && s.segTitle) {
          drawParts(boxX + 2, boxW - 4, sy - 2, s.segTitle, s.parts);
        }
        cy += boxH;
      }
    }

    y += h + 4;
    if (m.pause) drawPause(m.pause);
  };

  // A pause strip: tinted with its reason's colour (as in the app), a dot, the
  // name + duration on the left and when it runs on the right.
  const drawPause = (p: NonNullable<CardModel['pause']>) => {
    const H = 7;
    ensure(H + 4);
    const c = hexToRgb(p.hex);
    const mix = (k: number): RGB => [
      Math.round(c[0] * k + 255 * (1 - k)),
      Math.round(c[1] * k + 255 * (1 - k)),
      Math.round(c[2] * k + 255 * (1 - k)),
    ];
    setFill(mix(0.08));
    setDraw(mix(0.4));
    doc.roundedRect(margin, y, contentW, H, 1.5, 1.5, 'FD');
    setFill(c);
    doc.circle(margin + 4, y + H / 2, 1.1, 'F');
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    const whenW = p.when ? doc.getTextWidth(p.when) + 4 : 0;
    doc.setFont('helvetica', 'bold');
    setText(INK);
    doc.text(fit(p.label, contentW - 10 - whenW), margin + 7, y + 4.7);
    if (p.when) {
      doc.setFont('helvetica', 'normal');
      setText(SOFT);
      doc.text(p.when, margin + contentW - 3, y + 4.7, { align: 'right' });
    }
    y += H + 4;
  };

  cards.forEach(drawCard);

  return doc.output('blob');
}
