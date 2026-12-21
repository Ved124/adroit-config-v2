// pages/api/blob-upload-token.js
// Authorizes client-direct uploads to Vercel Blob for large proposal PDFs.
// The full multi-page proposal (rendered at 2x scale, multiple pages) can
// exceed Vercel's platform-level request body limit when POSTed through a
// normal API route as base64 — that limit applies to the inbound request to
// the function itself and can't be raised via next.config, regardless of
// the api.bodyParser.sizeLimit set on the route. Uploading directly from
// the browser to Blob storage bypasses that function body entirely; this
// route only ever handles the small token-exchange handshake.
import { handleUpload } from "@vercel/blob/client";
import { ACCESS_COOKIE, ADMIN_COOKIE, roleFromTokens } from "../../src/lib/access";

export default async function handler(request, response) {
  // This route is reachable without a cookie on purpose (middleware.js lets it through): Vercel's storage service calls
  // it back from its own servers when an upload has finished, and that call carries no login. So the login is checked
  // here, only for the request that hands out an upload permit. The completion call is verified by handleUpload itself
  // (it checks Vercel's signature). When the staff lock is off (no STAFF_PASSWORD) nothing changes.
  if (process.env.STAFF_PASSWORD && request.body?.type !== "blob.upload-completed") {
    const role = await roleFromTokens({ accessToken: request.cookies?.[ACCESS_COOKIE], adminToken: request.cookies?.[ADMIN_COOKIE] });
    if (!role) return response.status(401).json({ error: "Login required." });
  }

  // Client-direct uploads only make sense in Cloud Mode. Exhibition WiFi
  // (local) Mode intentionally keeps everything on the laptop's disk
  // instead of Blob, and isn't running behind Vercel's edge in the first
  // place, so it never hits the body-size limit this route exists to work
  // around — refuse here and let the caller fall back to the original
  // same-request upload path.
  if (!process.env.VERCEL || !process.env.BLOB_READ_WRITE_TOKEN) {
    return response.status(400).json({ error: "Client-direct upload not available in local mode" });
  }

  try {
    const jsonResponse = await handleUpload({
      body: request.body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        // only quotation PDFs under downloads/, nothing else in the store, and not unlimited in size
        if (!/^downloads\/[A-Za-z0-9_.-]{1,160}\.pdf$/.test(String(pathname || "")) || String(pathname).includes("..")) {
          throw new Error("This upload location is not allowed.");
        }
        return {
          allowedContentTypes: ["application/pdf"],
          maximumSizeInBytes: 30 * 1024 * 1024,
          addRandomSuffix: false,
        };
      },
      onUploadCompleted: async () => {},
    });
    return response.status(200).json(jsonResponse);
  } catch (error) {
    return response.status(400).json({ error: error.message || "Upload token generation failed" });
  }
}
