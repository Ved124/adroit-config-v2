// src/lib/proforma/layout.js
//
// Works out where everything goes and returns, for each A4 page, a flat list of drawing operations (rectangles,
// lines, text, images) in points. A long item list continues onto further pages. The same lists are drawn two ways:
//   - into a PDF with real, selectable text (src/lib/proforma/pdf.js)
//   - as an SVG for the live preview (components/proforma/ProformaPreview.jsx)
// so the preview is exactly what the PDF contains. Text is measured with the same font in both.
//
// Layout follows Adroit's existing proforma: logo + company block, office / shipping address blocks with the
// order, PI and GSTIN references, the item table with CGST / SGST / IGST columns, delivery / payment terms and
// the totals, the amount in words, bank details and the signature block.
import { MAX_ITEMS, calcForDoc, fmtDMY, formatMoney, formatMoneyAuto, formatNumber } from "./gst";

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;

const X0 = 25.5;
const BW = PAGE_W - 2 * X0; // width of the bordered sheet
const THIN = 0.6;
const OUTER = 1.5;
const GREY = "#d9d9d9";
const PAD = 3.7;
const FS = { body: 8.6, small: 7.5, head: 7.2, name: 9.8, title: 14.5, sign: 9.4 };
const LH = 1.3;
const MIN_ROWS = 8; // the item area is padded with empty rows, as on the existing sheet

// widths of the item table columns (sum = BW)
const COLS = [28, 110.28, 42, 20, 24, 52, 52, 19.5, 52.5, 19.5, 52.5, 19.5, 52.5];
const [C_SR, C_DESC, C_HSN, C_QTY, C_UOM, C_RATE, C_TAX, C_CR, C_CA, C_SR2, C_SA, C_IR, C_IA] = COLS.map((_, i) => i);

export const IMAGE_KEYS = ["logo", "signature", "stamp"];

const titleCase = (s) => String(s || "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
const rateTxt = (r) => (r ? String(Number(Number(r).toFixed(2))) : "0");

// Greedy word wrap with explicit line breaks; a single word wider than the cell is broken by letters.
export function wrapText(measure, str, maxW, size, bold = false) {
  const out = [];
  for (const para of String(str ?? "").split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(""); continue; }
    let cur = "";
    const push = () => { out.push(cur); cur = ""; };
    for (let w of words) {
      while (measure(w, size, bold) > maxW && w.length > 1) {
        // break an over-long word
        let n = w.length - 1;
        while (n > 1 && measure(w.slice(0, n), size, bold) > maxW) n--;
        if (cur) push();
        out.push(w.slice(0, n));
        w = w.slice(n);
      }
      const trial = cur ? `${cur} ${w}` : w;
      if (cur && measure(trial, size, bold) > maxW) { push(); cur = w; } else cur = trial;
    }
    if (cur) out.push(cur);
  }
  return out;
}

// doc: the proforma record (seller block included). env: { measure(str,size,bold)->pt, imageSizes:{logo:{w,h},...} }
export function layoutProforma(doc, { grouping = "intl", watermark = "", measure, imageSizes = {} } = {}) {
  const pages = [];
  let ops = []; // the page being drawn
  const calc = calcForDoc(doc);
  const seller = doc.seller || {};
  const buyer = doc.buyer || {};
  const g = { grouping };
  const money2 = (n) => formatMoney(n, g);
  const moneyAuto = (n) => formatMoneyAuto(n, g);
  const lineH = (size) => size * LH;

  const text = (s, x, y, o = {}) => ops.push({ t: "text", s: String(s), x, y, size: o.size || FS.body, bold: !!o.bold, color: o.color || "#000000", align: o.align || "left", angle: o.angle || 0, opacity: o.opacity ?? 1 });
  const line = (x1, y1, x2, y2, lw = THIN, color = "#000000") => ops.push({ t: "line", x1, y1, x2, y2, lw, color });
  const rect = (x, y, w, h, o = {}) => ops.push({ t: "rect", x, y, w, h, fill: o.fill || null, stroke: o.stroke || null, lw: o.lw ?? THIN });
  const wrap = (s, w, size, bold) => wrapText(measure, s, w, size, bold);
  // draws lines of text in a cell, first baseline at top + pad
  const textBlock = (lines, x, top, size, o = {}) => lines.forEach((l, i) => l && text(l, x, top + 2.4 + size * 0.86 + i * lineH(size), { size, ...o }));

  // ---------------------------------------------------------------- title
  const title = () => {
    const titleY = 56;
    text("PROFORMA INVOICE", PAGE_W / 2, titleY, { size: FS.title, bold: true, color: "#4a7ebb", align: "center" });
    const tw = measure("PROFORMA INVOICE", FS.title, true);
    line(PAGE_W / 2 - tw / 2, titleY + 2, PAGE_W / 2 + tw / 2, titleY + 2, 0.9, "#4a7ebb");
  };
  title();

  const top = 70;
  let y = top;

  // ---------------------------------------------------------------- company header
  const HEAD_H = 96;
  const logoBoxW = 247.5;
  const ls = imageSizes.logo || { w: 891, h: 255 };
  const logoW = 184, logoH = (logoW * ls.h) / ls.w;
  if (seller.logoImage) ops.push({ t: "image", key: "logo", x: X0 + (logoBoxW - logoW) / 2, y: y + (HEAD_H - logoH) / 2, w: logoW, h: logoH });
  const info = [];
  if (seller.name) info.push({ s: seller.name, size: FS.name, bold: true });
  (seller.addressLines || []).forEach((l) => info.push({ s: l, size: FS.body }));
  if (seller.email) info.push({ s: `Email: ${seller.email}`, size: FS.body });
  if (seller.website) info.push({ s: `Website: ${seller.website}`, size: FS.body, color: "#4472c4" });
  const infoH = info.reduce((a, i) => a + lineH(i.size), 0);
  let iy = y + (HEAD_H - infoH) / 2;
  info.forEach((i) => { text(i.s, X0 + logoBoxW + 8, iy + i.size * 0.95, { size: i.size, bold: i.bold, color: i.color }); iy += lineH(i.size); });
  y += HEAD_H;
  line(X0, y, X0 + BW, y);

  // ---------------------------------------------------------------- addresses and references
  const half = BW / 2;
  const billing = buyer.billing || {};
  const shipping = buyer.sameAsBilling ? billing : buyer.shipping || {};
  const addrRows = (b) => {
    const l = String(b.address || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    return [b.name || "", l[0] || "", l.slice(1).join(", ") || "", b.state || ""];
  };
  const L = addrRows(billing), R = addrRows({ ...shipping, name: shipping.name || billing.name });
  const orderNo = doc.poNo || doc.quote?.ref || "";
  const orderDate = doc.poNo ? doc.poDate : doc.quote?.date;
  const pairs = [
    [{ t: L[0], b: true }, { t: R[0], b: true }],
    [{ t: L[1] }, { t: R[1] }],
    [{ t: L[2] }, { t: R[2] }],
    [{ t: L[3], b: true }, { t: R[3], b: true }],
    [{ t: `Order No: ${orderNo}` }, { t: `PI No.: ${doc.piNumber || "(assigned when issued)"}` }],
    [{ t: `Date: ${fmtDMY(orderDate)}` }, { t: `Date: ${fmtDMY(doc.piDate)}` }],
    [{ t: `Dispatch Mode: ${doc.terms?.dispatchMode || ""}` }, { t: `GSTIN No.: ${buyer.gstin || ""}` }],
  ];
  const ROW = 14.4;
  rect(X0, y, half, ROW, { fill: GREY });
  rect(X0 + half, y, half, ROW, { fill: GREY });
  text("Customer's Office Address", X0 + half / 2, y + 10.2, { align: "center" });
  text("Customer's Shipping Address", X0 + half + half / 2, y + 10.2, { align: "center" });
  const addrTop = y;
  y += ROW;
  line(X0, y, X0 + BW, y);
  pairs.forEach((p, i) => {
    const lw = wrap(p[0].t, half - 2 * PAD, FS.body, p[0].b), rw = wrap(p[1].t, half - 2 * PAD, FS.body, p[1].b);
    const h = Math.max(ROW, Math.max(lw.length, rw.length) * lineH(FS.body) + 3.5);
    textBlock(lw, X0 + PAD, y, FS.body, { bold: p[0].b });
    textBlock(rw, X0 + half + PAD, y, FS.body, { bold: p[1].b });
    y += h;
    if (i < pairs.length - 1) line(X0, y, X0 + BW, y);
  });
  line(X0 + half, addrTop, X0 + half, y); // divider between the two address columns
  line(X0, y, X0 + BW, y);

  // ---------------------------------------------------------------- item table
  const xs = [X0];
  COLS.forEach((w) => xs.push(xs[xs.length - 1] + w));
  const cx = (i) => xs[i], cw = (i) => COLS[i];
  const mid = (a, b) => (xs[a] + xs[b + 1]) / 2; // centre of columns a..b
  const vline = (i, y1, y2) => line(xs[i], y1, xs[i], y2); // left edge of column i

  // header: two rows (CGST / SGST / IGST groups on top, RATE / AMT below)
  const H1 = 13.5, H2 = 13.5, HH = H1 + H2;
  const tableHeader = () => {
    rect(X0, y, BW, HH, { fill: GREY });
    const headTop = y;
    const headLabels = [[C_SR, "SR.NO."], [C_DESC, "DESCRIPTION"], [C_HSN, "HSN/SAC CODE"], [C_QTY, "QTY"], [C_UOM, "UOM"], [C_RATE, "RATE (INR)"], [C_TAX, "TAXABLE VALUE"]];
    headLabels.forEach(([c, label]) => {
      const ls2 = wrap(label, cw(c) - 4, FS.head, false);
      const bottom = headTop + HH - 3.2;
      ls2.forEach((s, k) => text(s, mid(c, c), bottom - (ls2.length - 1 - k) * lineH(FS.head), { size: FS.head, align: "center" }));
    });
    [[C_CR, "CGST"], [C_SR2, "SGST"], [C_IR, "IGST"]].forEach(([c, label]) => {
      text(label, mid(c, c + 1), headTop + 9.6, { size: FS.head, align: "center" });
      line(xs[c], headTop + H1, xs[c + 2], headTop + H1);
      text("RATE", mid(c, c), headTop + H1 + 9.6, { size: FS.head, align: "center" });
      text("AMT", mid(c + 1, c + 1), headTop + H1 + 9.6, { size: FS.head, align: "center" });
    });
    y += HH;
    line(X0, y, X0 + BW, y);
    return headTop;
  };

  // item rows
  const items = (doc.lines || []).slice(0, MAX_ITEMS);
  const sameHsn = items.length > 0 && items.every((l) => String(l.hsn) === String(items[0].hsn));
  const showCgst = calc.taxMode === "intra", showIgst = calc.taxMode === "inter";
  const num = (s, c, yy, o = {}) => {
    let size = FS.small;
    while (size > 5.6 && measure(s, size, false) > cw(c) - 3.4) size -= 0.2; // a very large amount shrinks a little instead of spilling over
    text(s, xs[c + 1] - 2, yy, { size, align: "right", ...o });
  };
  const ctr = (s, c, yy) => text(s, mid(c, c), yy, { size: FS.small, align: "center" });
  const MINROW = 15.6;
  const desc = items.map((l) => wrap(l.description, cw(C_DESC) - 2 * PAD, FS.small, false));
  const rowH = (i) => (i < items.length ? Math.max(MINROW, desc[i].length * lineH(FS.small) + 4.4) : MINROW);
  // rows: item numbers to print on this page (numbers past the last item are the empty padding rows)
  const drawRows = (rows) => {
    const bodyTop = y;
    rows.forEach((i, k) => {
      const l = items[i], r = calc.rows[i];
      const base = y + 2.4 + FS.small * 0.86;
      if (l) {
        ctr(String(i + 1), C_SR, base);
        textBlock(desc[i], cx(C_DESC) + PAD, y, FS.small);
        if (!sameHsn) ctr(l.hsn, C_HSN, base);
        ctr(formatNumber(l.qty, { decimals: Number.isInteger(Number(l.qty)) ? 0 : 2 }), C_QTY, base);
        ctr(l.uom, C_UOM, base);
        num(money2(l.rate), C_RATE, base);
        num(money2(r.taxable), C_TAX, base);
        ctr(rateTxt(r.cgstRate), C_CR, base);
        num(showCgst ? money2(r.cgst) : "0", C_CA, base);
        ctr(rateTxt(r.sgstRate), C_SR2, base);
        num(showCgst ? money2(r.sgst) : "0", C_SA, base);
        ctr(rateTxt(r.igstRate), C_IR, base);
        num(showIgst ? money2(r.igst) : "0", C_IA, base);
      }
      y += rowH(i);
      if (sameHsn && k < rows.length - 1) {
        // the HSN code is one merged cell down the whole item block: no row lines through it
        line(X0, y, xs[C_HSN], y);
        line(xs[C_HSN + 1], y, X0 + BW, y);
      } else line(X0, y, X0 + BW, y);
    });
    if (sameHsn && rows.length) text(items[0].hsn, mid(C_HSN, C_HSN), bodyTop + (y - bodyTop) / 2 + 3, { size: FS.small, align: "center" });
  };
  const verticals = (headTop, bottom) => {
    for (let i = 1; i < COLS.length; i++) {
      if (i === C_CA || i === C_SA || i === C_IA) {
        // between the RATE and AMT sub-columns of a group: only below the group header
        vline(i, headTop + H1, bottom);
      } else vline(i, headTop, bottom);
    }
  };

  // ---------------------------------------------------------------- what goes under the last item
  const TOT_H = 15.6, SIGN_H = 86, signW = 201;
  const rightW = 206.6, labW = 112.5, colonW = 6;
  const leftW = BW - rightW;
  const rx = X0 + leftW;
  const roundRow = calc.roundOff !== 0;
  const termRows = [
    { left: `Delivery: ${doc.terms?.delivery || ""}`, label: "Total", val: moneyAuto(calc.taxable) },
    { left: `Payment Terms: ${doc.terms?.paymentTerms || ""}`, label: "Total Tax", val: moneyAuto(calc.tax) },
    { left: `Remarks: ${doc.terms?.remarks || ""}`, label: roundRow ? "Round off" : "", val: roundRow ? `${formatNumber(calc.roundOff, { ...g, decimals: 2 })}₹` : "" },
    { left: "", label: "Invoice Total :", val: moneyAuto(calc.total), total: true },
  ].map((r) => {
    const lw = wrap(r.left, leftW - 2 * PAD, FS.body, false);
    return { ...r, lw, h: Math.max(15.8, lw.length * lineH(FS.body) + 3.5) };
  });
  const wl = wrap(`Invoice Value(In words): ${calc.words}`, BW - 2 * PAD, FS.body, false);
  const wordsH = Math.max(15.8, wl.length * lineH(FS.body) + 3.5);
  const footerH = TOT_H + termRows.reduce((sum, r) => sum + r.h, 0) + wordsH + SIGN_H;

  const footer = (headTop) => {
    // totals row
    const tb = y + 2.4 + FS.body * 0.86;
    text("Total", cx(C_SR) + PAD, tb, { size: FS.body });
    if (calc.qty) ctr(formatNumber(calc.qty, { decimals: Number.isInteger(calc.qty) ? 0 : 2 }), C_QTY, tb);
    num(money2(calc.taxable), C_TAX, tb);
    num(moneyAuto(calc.cgst), C_CA, tb);
    num(moneyAuto(calc.sgst), C_SA, tb);
    num(moneyAuto(calc.igst), C_IA, tb);
    const tableBottomTotals = y + TOT_H;
    verticals(headTop, tableBottomTotals); // vertical lines of the whole table (header, rows, total row)
    y = tableBottomTotals;
    line(X0, y, X0 + BW, y);

    // terms and totals
    const termTop = y;
    let totalRowTop = y;
    termRows.forEach((r) => {
      if (r.total) totalRowTop = y;
      textBlock(r.lw, X0 + PAD, y, FS.body);
      if (r.total) {
        rect(rx, y, rightW, r.h, { fill: GREY });
        text(r.label, rx + labW + colonW - PAD, y + 2.4 + FS.body * 0.86 + 0.3, { align: "right" });
        text(r.val, X0 + BW - PAD, y + 2.4 + FS.body * 0.86 + 0.3, { align: "right", bold: true });
      } else {
        text(r.label, rx + labW / 2, y + 2.4 + FS.body * 0.86, { align: "center" });
        if (r.label) text(":", rx + labW + colonW / 2, y + 2.4 + FS.body * 0.86, { align: "center" });
        text(r.val, X0 + BW - PAD, y + 2.4 + FS.body * 0.86, { align: "right" });
      }
      y += r.h;
      line(X0, y, X0 + BW, y);
    });
    line(rx, termTop, rx, y);
    line(rx + labW, termTop, rx + labW, totalRowTop);
    line(rx + labW + colonW, termTop, rx + labW + colonW, y);

    // amount in words
    textBlock(wl, X0 + PAD, y, FS.body);
    y += wordsH;
    line(X0, y, X0 + BW, y);

    // bank + signature
    const bankLines = [
      `${[seller.bankName, "A/C NO.: " + (seller.accountNo || "")].filter(Boolean).join(" ")} / IFSC CODE : ${seller.ifsc || ""}`,
      ...(seller.branch ? [`BRANCH: ${seller.branch}`] : []),
      `GSTIN NO.: ${seller.gstin || ""}`,
    ];
    bankLines.forEach((s, i) => text(s, X0 + PAD + 1, y + 14 + i * lineH(FS.body) * 1.2, { size: FS.body }));
    const sx = X0 + BW - signW;
    line(sx, y, sx, y + SIGN_H);
    text(`For ${titleCase(seller.name)}`, sx + signW / 2, y + 13, { size: FS.sign, align: "center" });
    const st = imageSizes.stamp || { w: 1, h: 1 }, sg = imageSizes.signature || { w: 96, h: 58 };
    if (seller.useStamp && seller.stampImage) { const s = Math.min(50 / st.w, 50 / st.h); ops.push({ t: "image", key: "stamp", x: sx + 18, y: y + 18, w: st.w * s, h: st.h * s }); }
    if (seller.useSignature && seller.signatureImage) { const s = Math.min(72 / sg.w, 44 / sg.h); ops.push({ t: "image", key: "signature", x: sx + 70, y: y + 21, w: sg.w * s, h: sg.h * s }); }
    text(seller.signatoryLabel || "Authorised Signatory", sx + signW / 2, y + SIGN_H - 6, { size: FS.sign, align: "center" });
    y += SIGN_H;
  };

  // ---------------------------------------------------------------- which items go on which page
  const BOTTOM = PAGE_H - 20;
  const NOTE_H = 15.6, CONT_H = 16; // "continued on the next page" / the reference band of a further page
  const firstRoom = BOTTOM - (y + HH);
  const moreRoom = BOTTOM - (top + CONT_H + HH);
  const span = (rows) => rows.reduce((sum, i) => sum + rowH(i), 0);
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  // one page when it all fits, padded with empty rows (fewer of them if long descriptions need the space)
  let padded = Math.max(MIN_ROWS, items.length);
  while (padded > items.length && span(range(padded)) + footerH > firstRoom) padded--;
  let chunks = [range(padded)];
  if (span(chunks[0]) + footerH > firstRoom) {
    chunks = [[]];
    let room = firstRoom - NOTE_H;
    items.forEach((_, i) => {
      const chunk = chunks[chunks.length - 1];
      if (chunk.length && span(chunk) + rowH(i) > room) { chunks.push([i]); room = moreRoom - NOTE_H; }
      else chunk.push(i);
    });
    // totals and signature follow the last items; if they do not fit under them, a few items move over with them
    const last = chunks[chunks.length - 1];
    if (span(last) + footerH > (chunks.length === 1 ? firstRoom : moreRoom)) {
      let n = Math.min(3, last.length - 1);
      while (n > 0 && span(last.slice(-n)) + footerH > moreRoom) n--;
      chunks.push(n > 0 ? last.splice(-n) : []);
    }
  }

  chunks.forEach((rows, p) => {
    if (p > 0) {
      pages.push(ops);
      ops = [];
      title();
      y = top;
      rect(X0, y, BW, CONT_H, { fill: GREY });
      text(`PI No.: ${doc.piNumber || "(assigned when issued)"}    Date: ${fmtDMY(doc.piDate)}`, X0 + PAD, y + 11);
      text(`${String(billing.name || "").slice(0, 55)} (continued)`, X0 + BW - PAD, y + 11, { align: "right" });
      y += CONT_H;
      line(X0, y, X0 + BW, y);
    }
    const headTop = tableHeader();
    drawRows(rows);
    if (p === chunks.length - 1) footer(headTop);
    else {
      verticals(headTop, y);
      text("Continued on the next page", X0 + BW - PAD, y + 11, { size: FS.small, align: "right" });
      y += NOTE_H;
    }
    rect(X0, top, BW, y - top, { stroke: "#000000", lw: OUTER }); // outer border
    if (chunks.length > 1) text(`Page ${p + 1} of ${chunks.length}`, PAGE_W / 2, PAGE_H - 8, { size: FS.head, align: "center" });
    if (watermark) text(watermark, PAGE_W / 2 + 8, 470, { size: 98, bold: true, color: "#b40000", align: "center", angle: 24, opacity: 0.13 });
  });
  pages.push(ops);
  return { pages, height: y };
}
