// src/lib/proforma/settings.js
// Default proforma settings and their validation. Company bank details and GSTIN are NOT in this file on purpose:
// they are entered once on the admin Proforma Settings page and kept in the login-protected proforma store.
import { DEFAULT_PI_PATTERN, checkGstin } from "./gst";

export const DEFAULT_SETTINGS = {
  companyName: "ADROIT EXTRUSION",
  addressLines: ["Survey 822, Village Bhumapura,", "Ahmedabad - Mahemdavad Road, Dist. Kheda", "Gujarat - 387130"],
  email: "info@adroitextrusion.com",
  website: "www.adroitextrusion.com",

  gstin: "",
  bankName: "",
  accountNo: "",
  ifsc: "",
  branch: "",

  signatoryLabel: "Authorised Signatory",
  useSignature: true,
  useStamp: true,
  logoImage: "/images/logo.jpg",
  signatureImage: "/images/Usign.png",
  stampImage: "/images/adroit stamp.png",

  defaultHsn: "84772000",
  defaultTaxRate: 18,
  defaultUom: "SET",

  piPattern: DEFAULT_PI_PATTERN,
  serialDigits: 2,
  nextSerial: 1,

  grouping: "intl", // "intl" 1,681,500.00  |  "indian" 16,81,500.00

  presets: {
    paymentTerms: [
      "30% Advance alongwith PO and balance before Dispatch.",
      "40% Security deposit alongwith PO and balance before Dispatch.",
    ],
    delivery: ["02 Months from date of Advance", "03 Months from date of Advance", "04 Months from date of Advance"],
    dispatchModes: ["BY ROAD", "BY SEA", "BY AIR"],
    remarks: ["Packing, Forwarding, Insurance & Transport charges extra"],
  },
};

const str = (v, max = 200) => String(v ?? "").trim().slice(0, max);
const strList = (v, maxItems = 20, maxLen = 300) => (Array.isArray(v) ? v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems) : []);

export function mergeSettings(saved) {
  const s = saved && typeof saved === "object" ? saved : {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    addressLines: Array.isArray(s.addressLines) && s.addressLines.length ? s.addressLines : DEFAULT_SETTINGS.addressLines,
    presets: {
      paymentTerms: s.presets?.paymentTerms?.length ? s.presets.paymentTerms : DEFAULT_SETTINGS.presets.paymentTerms,
      delivery: s.presets?.delivery?.length ? s.presets.delivery : DEFAULT_SETTINGS.presets.delivery,
      dispatchModes: s.presets?.dispatchModes?.length ? s.presets.dispatchModes : DEFAULT_SETTINGS.presets.dispatchModes,
      remarks: s.presets?.remarks?.length ? s.presets.remarks : DEFAULT_SETTINGS.presets.remarks,
    },
  };
}

// -> { settings, errors[] }
export function sanitizeSettings(input) {
  const i = input && typeof input === "object" ? input : {};
  const errors = [];
  const gstin = String(i.gstin ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (gstin) {
    const g = checkGstin(gstin);
    // your own number must be exactly right (customers' numbers only get a warning on a wrong last character)
    if (!g.valid || !g.checksumOk) errors.push(g.message || "Your company GSTIN is not valid.");
  }
  const pattern = str(i.piPattern || DEFAULT_PI_PATTERN, 60);
  if (!pattern.includes("{SERIAL}")) errors.push("The PI number format must contain {SERIAL}.");
  const nextSerial = Math.floor(Number(i.nextSerial));
  if (!(nextSerial >= 1)) errors.push("Next serial must be 1 or more.");
  const serialDigits = Math.floor(Number(i.serialDigits));
  const defaultTaxRate = Number(i.defaultTaxRate);
  if (!(defaultTaxRate >= 0 && defaultTaxRate <= 28)) errors.push("Default GST rate must be between 0 and 28.");
  const defaultHsn = str(i.defaultHsn, 8);
  if (!/^\d{4,8}$/.test(defaultHsn)) errors.push("Default HSN must be 4 to 8 digits.");
  const ifsc = str(i.ifsc, 11).toUpperCase();
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) errors.push("IFSC code looks wrong (e.g. ABCD0123456).");
  const addressLines = strList(i.addressLines, 6, 120);
  if (!addressLines.length) errors.push("Enter the company address.");
  const settings = {
    companyName: str(i.companyName, 80) || DEFAULT_SETTINGS.companyName,
    addressLines: addressLines.length ? addressLines : DEFAULT_SETTINGS.addressLines,
    email: str(i.email, 120),
    website: str(i.website, 120),
    gstin,
    bankName: str(i.bankName, 80),
    accountNo: str(i.accountNo, 30).replace(/\s+/g, ""),
    ifsc,
    branch: str(i.branch, 80),
    signatoryLabel: str(i.signatoryLabel, 60) || DEFAULT_SETTINGS.signatoryLabel,
    useSignature: !!i.useSignature,
    useStamp: !!i.useStamp,
    logoImage: DEFAULT_SETTINGS.logoImage,
    signatureImage: DEFAULT_SETTINGS.signatureImage,
    stampImage: DEFAULT_SETTINGS.stampImage,
    defaultHsn,
    defaultTaxRate,
    defaultUom: str(i.defaultUom, 12).toUpperCase() || DEFAULT_SETTINGS.defaultUom,
    piPattern: pattern,
    serialDigits: serialDigits >= 1 && serialDigits <= 6 ? serialDigits : 2,
    nextSerial: nextSerial >= 1 ? nextSerial : 1,
    grouping: i.grouping === "indian" ? "indian" : "intl",
    presets: {
      paymentTerms: strList(i.presets?.paymentTerms),
      delivery: strList(i.presets?.delivery),
      dispatchModes: strList(i.presets?.dispatchModes),
      remarks: strList(i.presets?.remarks),
    },
  };
  for (const [k, label] of [["paymentTerms", "payment terms"], ["delivery", "delivery"], ["dispatchModes", "dispatch mode"], ["remarks", "remarks"]]) {
    if (!settings.presets[k].length) errors.push(`Keep at least one ${label} wording.`);
  }
  return { settings, errors };
}

// Seller block copied onto every proforma (so an old proforma keeps the details it was issued with)
export function sellerSnapshot(s) {
  return {
    name: s.companyName,
    addressLines: s.addressLines,
    email: s.email,
    website: s.website,
    gstin: s.gstin,
    stateCode: checkGstin(s.gstin).stateCode || "",
    bankName: s.bankName,
    accountNo: s.accountNo,
    ifsc: s.ifsc,
    branch: s.branch,
    signatoryLabel: s.signatoryLabel,
    useSignature: !!s.useSignature,
    useStamp: !!s.useStamp,
    logoImage: s.logoImage,
    signatureImage: s.signatureImage,
    stampImage: s.stampImage,
  };
}
