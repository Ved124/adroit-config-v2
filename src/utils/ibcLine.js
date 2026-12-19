// src/utils/ibcLine.js
//
// The one place that decides whether a quote is an IBC (internal bubble cooling) line.
//
// isIbcMachine: the machine itself is an IBC machine (rules that follow the machine, such as the
//   winder running on a loadcell).
//   - A selected model answers by its own `isIbc` flag.
//   - A custom build (no model) answers by the tab it was started from (`customer.ibcFamily`).
//   - A model record that can no longer be found (deleted custom model, very old quote) falls back
//     to the saved model name containing "IBC".
// isIbcLine: the above, or the IBC System has been added to the line (an OBC machine upgraded
//   with IBC). Used for what is shown: the add-on rules, the "required" chillers, the cover picture.
export function isIbcMachine({ model = null, customer = null, label = "" } = {}) {
  if (model?.isIbc) return true;
  if (!model && customer?.ibcFamily) return true;
  return String(label || "").toLowerCase().includes("ibc");
}

export function isIbcLine({ model = null, selected = [], selectedAddons = [], customer = null, label = "" } = {}) {
  if (isIbcMachine({ model, customer, label })) return true;
  return (
    (selected || []).some((x) => x?.id === "ibc-system") ||
    (selectedAddons || []).some((x) => x?.id === "ibc-system")
  );
}

// Add-ons that do not apply to an IBC machine: the IBC System itself is already part of the
// line, IBC winders always run on a loadcell, and the manual back-to-back winder is not used.
// (They stay visible when a quote already has one selected.)
export const IBC_HIDDEN_ADDON_IDS = [
  "ibc-system",
  "addon-loadcell-tension",
  "winder-manual-back-to-back-dynamic",
];

export const IBC_CHILLER_IDS = ["chiller-ibc-dynamic", "chiller-ibc-water-dynamic"];

// Re-orders / trims the add-on categories for an IBC line.
export function applyIbcAddonRules(out, selectedAddons = []) {
  const keep = (a) =>
    !IBC_HIDDEN_ADDON_IDS.includes(a.id) || (selectedAddons || []).some((s) => s.id === a.id);

  const result = {};
  for (const [category, items] of Object.entries(out)) {
    const kept = items.filter(keep);
    if (kept.length > 0) result[category] = kept;
  }

  // IBC chillers first inside the Chiller section, and the Chiller section first on the page.
  if (result["Chiller"]) {
    const chillers = result["Chiller"];
    const ibc = chillers.filter((a) => IBC_CHILLER_IDS.includes(a.id));
    const rest = chillers.filter((a) => !IBC_CHILLER_IDS.includes(a.id));
    const { Chiller: _ignored, ...others } = result;
    return { Chiller: [...ibc, ...rest], ...others };
  }
  return result;
}
