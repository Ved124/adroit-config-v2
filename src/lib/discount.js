// src/lib/discount.js
// The discount limit: pure rules used by the summary page and the server (no storage, no secrets).
//
// The owner sets a limit (admin Settings -> "Discount limit"). A discount at or below it needs nothing. Above it, the
// quotation needs approval: the admin enters the admin password once for that quotation and that discount, or an
// admin is signed in. The limit is empty by default (no limit), so nothing changes until the owner sets one.

export function readLimit(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

// approval: { percent, serial } saved on the quotation after the admin approved it.
// -> { limit, over, needsApproval, approved }
export function discountStatus({ limit, discount, isAdmin = false, approval = null, serial = "" } = {}) {
  const l = readLimit(limit);
  const d = Number(discount) || 0;
  if (l === null || d <= l) return { limit: l, over: false, needsApproval: false, approved: false };
  if (isAdmin) return { limit: l, over: true, needsApproval: false, approved: true };
  const ok = !!approval && Number(approval.percent) >= d && (!approval.serial || !serial || approval.serial === serial);
  return { limit: l, over: true, needsApproval: !ok, approved: ok };
}

// what the leads dashboard shows for a saved quotation: 0 within limit (or no limit), 1 over but approved, 2 over and NOT approved
export function discountFlag({ limit, discount, approved }) {
  const l = readLimit(limit);
  if (l === null || (Number(discount) || 0) <= l) return 0;
  return approved ? 1 : 2;
}
