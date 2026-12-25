// components/proforma/ProformaPreview.jsx
// Live on-screen preview of the proforma. It draws the very same layout operations that go into the PDF
// (src/lib/proforma/layout.js), so the preview is what the PDF will contain.
import React, { useEffect, useMemo, useState } from "react";
import { layoutProforma, PAGE_H, PAGE_W } from "../../src/lib/proforma/layout";
import { loadEnv } from "../../src/lib/proforma/pdf";

const FONT_CSS = '@font-face{font-family:"NotoSansPI";src:url("/fonts/NotoSans-Regular.ttf") format("truetype");font-display:swap;}';

export function useProformaLayout(doc, { grouping = "intl", watermark = "" } = {}) {
  const seller = doc?.seller || {};
  const key = [seller.logoImage, seller.useSignature && seller.signatureImage, seller.useStamp && seller.stampImage].join("|");
  const [env, setEnv] = useState(null);
  useEffect(() => {
    let alive = true;
    loadEnv(seller).then((e) => alive && setEnv(e)).catch(() => {});
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!env || !doc) return null;
    const { pages } = layoutProforma(doc, { grouping, watermark, measure: env.measure, imageSizes: env.imageSizes });
    return { pages, images: env.images };
  }, [env, doc, grouping, watermark]);
}

// one SVG per page of the invoice
export default function ProformaPreview({ doc, grouping = "intl", watermark = "", width = 600 }) {
  const out = useProformaLayout(doc, { grouping, watermark });
  const height = (width * PAGE_H) / PAGE_W;
  return (
    <div id="proforma-preview" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {(out ? out.pages : [null]).map((ops, page) => (
        <svg key={page} viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} width={width} height={height} style={{ display: "block", background: "#fff" }} xmlns="http://www.w3.org/2000/svg">
          <style>{FONT_CSS}</style>
          {!ops ? (
            <text x={PAGE_W / 2} y={PAGE_H / 2} textAnchor="middle" fontSize="12" fill="#94a3b8">Preparing preview...</text>
          ) : (
        ops.map((o, i) => {
          if (o.t === "rect") return <rect key={i} x={o.x} y={o.y} width={o.w} height={o.h} fill={o.fill || "none"} stroke={o.stroke || "none"} strokeWidth={o.lw} />;
          if (o.t === "line") return <line key={i} x1={o.x1} y1={o.y1} x2={o.x2} y2={o.y2} stroke={o.color || "#000"} strokeWidth={o.lw} />;
          if (o.t === "image") { const im = out.images[o.key]; return im ? <image key={i} href={im.dataUrl} x={o.x} y={o.y} width={o.w} height={o.h} preserveAspectRatio="none" /> : null; }
          if (!o.s) return null;
          return (
            <text
              key={i}
              x={o.x}
              y={o.y}
              fontSize={o.size}
              fill={o.color}
              fontFamily='NotoSansPI, "Segoe UI", Arial, sans-serif'
              textAnchor={o.align === "center" ? "middle" : o.align === "right" ? "end" : "start"}
              stroke={o.bold ? o.color : "none"}
              strokeWidth={o.bold ? o.size * 0.03 : 0}
              opacity={o.opacity}
              transform={o.angle ? `rotate(${-o.angle} ${o.x} ${o.y})` : undefined}
              style={{ whiteSpace: "pre" }}
            >
              {o.s}
            </text>
          );
        })
          )}
        </svg>
      ))}
    </div>
  );
}
