import fs from 'fs';
import path from 'path';
import { put } from '@vercel/blob';
import { getNetworkIP } from '../../src/lib/networkIp';
import { recordMeta } from '../../src/lib/pipelineStore';
import { getCatalog } from '../../src/lib/catalogStore';
import { discountFlag, readLimit } from '../../src/lib/discount';
import { verifyApproval } from '../../src/lib/discountToken';
import { ACCESS_COOKIE, ADMIN_COOKIE, roleFromTokens } from '../../src/lib/access';

// What the saved quotation was worth and whether its discount was within the limit, so the leads dashboard can show
// both without opening every file. Never allowed to make the save itself fail.
async function noteSavedQuote(req, base, data) {
  try {
    const pricing = data?.pricing || {};
    const discount = Number(pricing.discount_percent) || 0;
    const value = Number(pricing.total_price) || Number(pricing.afterDiscount) || 0;
    let flag = 0;
    const limit = readLimit((await getCatalog())?.settings?.discountLimitPercent);
    if (limit !== null && discount > limit) {
      const role = await roleFromTokens({ accessToken: req.cookies?.[ACCESS_COOKIE], adminToken: req.cookies?.[ADMIN_COOKIE] });
      let approved = role === 'admin';
      if (!approved) {
        const c = data?._restore?.customer || {};
        const a = await verifyApproval(c.discountApproval?.token);
        approved = a.ok && a.percent >= discount && (!a.serial || a.serial === String(c.quoteSerial || ''));
      }
      flag = discountFlag({ limit, discount, approved });
    }
    await recordMeta({ base, value, discount, flag, currency: pricing.currency === 'USD' ? 'USD' : 'INR' });
  } catch (e) {
    console.error('save-kiosk: could not record the quotation summary:', e.message);
  }
}

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '25mb',
    },
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  try {
    const { pdfBase64, pdfUrl: alreadyUploadedPdfUrl, fullContextData } = req.body || {};
    const hasPdf = typeof alreadyUploadedPdfUrl === 'string' && alreadyUploadedPdfUrl ? true : typeof pdfBase64 === 'string' && !!pdfBase64;
    if (!hasPdf || !fullContextData || typeof fullContextData !== 'object') {
      return res.status(400).json({ error: 'A PDF and the quotation data are required.' });
    }

    // Naming Logic: Quoteref_customername_city
    const quoteRef = fullContextData?.quotation?.refNo || fullContextData?.quotation?.ref_no ||
                     fullContextData?.customer?.quotationRef || fullContextData?.customer?.ref || 'NoRef';
    const company = fullContextData?.customer?.company || fullContextData?.customer?.company_name || 'Visitor';
    const city = fullContextData?.customer?.city || 'NoCity';

    // each part is kept short: a file name over about 250 characters cannot be saved, and the lead was lost
    const safeRef = String(quoteRef).replace(/[^a-z0-9]/gi, '_').slice(0, 60);
    const safeCompany = String(company).replace(/[^a-z0-9]/gi, '_').slice(0, 60);
    const safeCity = String(city).replace(/[^a-z0-9]/gi, '_').slice(0, 40);

    // Add a short timestamp to prevent caching issues
    const ts = Date.now().toString().slice(-6);
    const baseFileName = `${safeRef}_${safeCompany}_${safeCity}_${ts}`;
    const pdfName = `${baseFileName}.pdf`;
    const jsonName = `${baseFileName}.json`;
    await noteSavedQuote(req, baseFileName, fullContextData);

    // The PDF may already be uploaded (client-direct-to-Blob, used for large
    // multi-page proposals that would otherwise exceed the platform request
    // body limit here — see pages/api/blob-upload-token.js). Only build a
    // buffer from pdfBase64 when we actually need to upload it ourselves.
    //
    // jsPDF's datauristring output is
    // "data:application/pdf;filename=generated.pdf;base64,<data>" — the
    // filename parameter means a prefix regex anchored to
    // "application/pdf;base64," never matches, so the whole data: URI
    // (including the "data:application/pdf;filename=..." text) was being
    // passed to Buffer.from(..., 'base64') unstripped. Node's base64
    // decoder doesn't error on invalid input, it just silently decodes
    // whatever valid-looking base64 characters it finds and stops at the
    // first character it can't parse as part of a token — so every PDF
    // saved through this fallback path (the ONLY path in local Exhibition
    // WiFi Mode) came out as a few garbage bytes instead of the real file,
    // while the JSON metadata alongside it (a separate field) stayed
    // completely correct — link at the comma after "base64" is real
    // regardless of what parameters precede it, so strip up to there
    // instead of matching the parameters themselves.
    const base64Marker = "base64,";
    const markerIndex = alreadyUploadedPdfUrl ? -1 : pdfBase64.indexOf(base64Marker);
    const pdfBuffer = alreadyUploadedPdfUrl
      ? null
      : Buffer.from(
          markerIndex === -1 ? pdfBase64 : pdfBase64.slice(markerIndex + base64Marker.length),
          'base64'
        );
    const jsonString = JSON.stringify(fullContextData, null, 2);
    const jsonBuffer = Buffer.from(jsonString, 'utf-8');

    // 2. CHECK MODE
    const BLOB_TOKEN = process.env.BLOB_READ_WRITE_TOKEN;
    const VERCEL_ENV = process.env.VERCEL;

    if (BLOB_TOKEN && VERCEL_ENV) {
      // === CLOUD MODE ===
      let blob;
      if (alreadyUploadedPdfUrl) {
        blob = { url: alreadyUploadedPdfUrl };
        await put(`data/${jsonName}`, jsonString, {
          access: 'public',
          contentType: 'application/octet-stream',
          contentDisposition: `attachment; filename="${jsonName}"`
        });
      } else {
        // Speed up by parallelizing the two uploads
        [blob] = await Promise.all([
          put(`downloads/${pdfName}`, pdfBuffer, { access: 'public', contentType: 'application/pdf' }),
          put(`data/${jsonName}`, jsonString, {
            access: 'public',
            contentType: 'application/octet-stream',
            contentDisposition: `attachment; filename="${jsonName}"`
          })
        ]);
      }

      return res.status(200).json({ url: blob.url, mode: 'cloud' });
    } else {
      // === LOCAL OFFLINE MODE ===
      const downloadDir = path.join(process.cwd(), 'public', 'downloads');
      if (!fs.existsSync(downloadDir)) fs.mkdirSync(downloadDir, { recursive: true });

      fs.writeFileSync(path.join(downloadDir, pdfName), pdfBuffer);
      fs.writeFileSync(path.join(downloadDir, jsonName), jsonBuffer);

      // GET SMART IP
      // Use the host header from the request (how the user is actually accessing it)
      // but fall back to network scanning if it's 'localhost'
      const hostHeader = req.headers.host || "";
      const isLocal = hostHeader.includes("localhost") || hostHeader.includes("127.0.0.1");
      
      let networkIp = getNetworkIP();
      if (hostHeader && !isLocal) {
        networkIp = hostHeader.split(":")[0];
      }
      
      const protocol = req.headers["x-forwarded-proto"] || "http";
      const port = hostHeader.split(":")[1] || "3000";

      const fileUrl = `${protocol}://${networkIp}:${port}/api/downloads/${pdfName}`;

      console.log("Local PDF generated:", fileUrl); // Check terminal to verify
      return res.status(200).json({ url: fileUrl, mode: "local" });
    }

  } catch (err) {
    console.error("Save Error:", err);
    res.status(500).json({ error: 'Processing failed' });
  }
}
