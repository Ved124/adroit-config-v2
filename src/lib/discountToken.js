// src/lib/discountToken.js   (server only)
// The admin's approval of one quotation's discount, as a signed token the quotation carries.
import { SignJWT, jwtVerify } from "jose";
import { accessSecret } from "./access";

export async function signApproval({ percent, serial }) {
  return new SignJWT({ kind: "discount", percent: Number(percent) || 0, serial: String(serial || "") })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(accessSecret());
}

// -> { ok, percent, serial }
export async function verifyApproval(token) {
  if (!token) return { ok: false };
  try {
    const { payload } = await jwtVerify(String(token), accessSecret());
    if (payload.kind !== "discount") return { ok: false };
    return { ok: true, percent: Number(payload.percent) || 0, serial: String(payload.serial || "") };
  } catch {
    return { ok: false };
  }
}
