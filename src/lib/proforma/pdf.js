// src/lib/proforma/pdf.js   (browser only)
// Draws the proforma layout (see layout.js) into an A4 PDF with real, selectable text, using the Noto Sans font
// that ships in /public/fonts (it has the rupee sign). Also measures text for the layout, and loads the logo,
// signature and stamp. The same measuring is used for the on-screen preview, so both match.
import { layoutProforma } from "./layout";

const FONT_URL = "/fonts/NotoSans-Regular.ttf";
const FONT_FILE = "NotoSans-Regular.ttf";
const FONT_NAME = "NotoSans";

let fontPromise = null;
let measurerPromise = null;
const imageCache = new Map();

function bufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function loadFontBase64() {
  if (!fontPromise) {
    fontPromise = fetch(FONT_URL)
      .then((r) => { if (!r.ok) throw new Error("Could not load the proforma font."); return r.arrayBuffer(); })
      .then(bufferToBase64)
      .catch((e) => { fontPromise = null; throw e; });
  }
  return fontPromise;
}

async function newPdf() {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true });
  pdf.addFileToVFS(FONT_FILE, await loadFontBase64());
  pdf.addFont(FONT_FILE, FONT_NAME, "normal");
  pdf.setFont(FONT_NAME, "normal");
  return pdf;
}

async function getMeasure() {
  if (!measurerPromise) {
    measurerPromise = newPdf().then((pdf) => (s, size) => { pdf.setFontSize(size); return pdf.getTextWidth(String(s)); }).catch((e) => { measurerPromise = null; throw e; });
  }
  return measurerPromise;
}

function loadImage(url) {
  if (!imageCache.has(url)) {
    imageCache.set(url, (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Could not load ${url}`);
      const blob = await res.blob();
      const dataUrl = await new Promise((resolve, reject) => { const r = new FileReader(); r.onloadend = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
      const dim = await new Promise((resolve) => { const im = new Image(); im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => resolve({ w: 1, h: 1 }); im.src = dataUrl; });
      return { dataUrl, w: dim.w, h: dim.h, format: /^data:image\/png/i.test(dataUrl) ? "PNG" : "JPEG" };
    })().catch((e) => { imageCache.delete(url); throw e; }));
  }
  return imageCache.get(url);
}

// -> { measure, images: { logo, signature, stamp }, imageSizes }   (an image that fails to load is simply left out)
export async function loadEnv(seller = {}) {
  const measure = await getMeasure();
  const images = {};
  const wanted = { logo: seller.logoImage, signature: seller.useSignature ? seller.signatureImage : "", stamp: seller.useStamp ? seller.stampImage : "" };
  await Promise.all(Object.entries(wanted).map(async ([k, url]) => { if (url) { try { images[k] = await loadImage(url); } catch { /* skip it */ } } }));
  const imageSizes = Object.fromEntries(Object.entries(images).map(([k, v]) => [k, { w: v.w, h: v.h }]));
  return { measure, images, imageSizes };
}

function drawOps(pdf, ops, images) {
  for (const o of ops) {
    if (o.t === "rect") {
      pdf.setLineWidth(o.lw || 0.6);
      if (o.fill) pdf.setFillColor(o.fill);
      if (o.stroke) pdf.setDrawColor(o.stroke);
      pdf.rect(o.x, o.y, o.w, o.h, o.fill && o.stroke ? "FD" : o.fill ? "F" : "S");
    } else if (o.t === "line") {
      pdf.setDrawColor(o.color || "#000000");
      pdf.setLineWidth(o.lw || 0.6);
      pdf.line(o.x1, o.y1, o.x2, o.y2);
    } else if (o.t === "text") {
      if (!o.s) continue;
      const faded = o.opacity != null && o.opacity < 1;
      if (faded) { pdf.saveGraphicsState(); pdf.setGState(new pdf.GState({ opacity: o.opacity, "stroke-opacity": o.opacity })); }
      pdf.setFontSize(o.size);
      pdf.setTextColor(o.color || "#000000");
      const opt = { align: o.align || "left" };
      if (o.angle) opt.angle = o.angle;
      if (o.bold) {
        // the project ships one weight of the font: bold is drawn as fill + a thin outline
        pdf.setDrawColor(o.color || "#000000");
        pdf.setLineWidth(o.size * 0.03);
        opt.renderingMode = "fillThenStroke";
      }
      pdf.text(o.s, o.x, o.y, opt);
      if (faded) pdf.restoreGraphicsState();
    } else if (o.t === "image") {
      const im = images[o.key];
      if (im) pdf.addImage(im.dataUrl, im.format, o.x, o.y, o.w, o.h);
    }
  }
}

export async function buildProformaPdf(doc, { grouping = "intl", watermark = "" } = {}) {
  const env = await loadEnv(doc.seller);
  const { pages } = layoutProforma(doc, { grouping, watermark, measure: env.measure, imageSizes: env.imageSizes });
  const pdf = await newPdf();
  pages.forEach((ops, i) => {
    if (i) pdf.addPage();
    drawOps(pdf, ops, env.images);
  });
  pdf.setProperties({ title: `Proforma Invoice ${doc.piNumber || ""}`.trim(), author: doc.seller?.name || "", subject: "Proforma Invoice", creator: "Adroit Configurator" });
  const blob = pdf.output("blob");
  const base64 = await new Promise((resolve, reject) => { const r = new FileReader(); r.onloadend = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
  return { blob, base64 };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
