// src/utils/includedUpgrades.js
//
// On mono and ABA machines these upgrades are not sold as separate optional equipment.
// When selected they are folded into the basic machine: the scope of supply and the
// technical annexures reflect them, their price is added to the basic machine price, and
// they are never listed in the Optional Equipment table. 3-layer / 5-layer machines keep
// their existing behaviour, so this always returns false for them.
export function isIncludedUpgrade(addon, machineType) {
  if (!addon || (machineType !== "mono" && machineType !== "aba")) return false;
  const id = addon.id || "";
  return (
    id.startsWith("bimetallic-upgrade-") ||
    id === "addon-loadcell-tension" ||
    id === "addon-lever-screen-changer" ||
    id === "die-rotation-addon" ||
    id === "winder-manual-back-to-back-dynamic" ||
    id === "addon-air-shaft-dynamic" ||
    id === "ibc-system"
  );
}
