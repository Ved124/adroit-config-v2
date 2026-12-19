// src/data/bimetallic.ts
import { MachineType, TechSpecMap } from "./extruders";

export interface BimetallicAddon {
  id: string;
  name: string;
  category: string;
  machineTypes: MachineType[];
  image: string;
  cardDesc: string;
  price: number;
  techDesc: TechSpecMap;
  scopeDesc?: string;
  isDynamic: boolean;
}

// Per extruder, by screw size. There is no bi-metallic option for 35 mm screws.
export const BIMETALLIC_PRICES = {
  "40": 40000,
  "45": 45000,
  "50": 100000,
  "55": 150000,
  "65": 200000,
  "75": 450000,
  "90": 600000
};

export const SCREW_SIZES = Object.keys(BIMETALLIC_PRICES);

export const BIMETALLIC_BASE: BimetallicAddon = {
  id: "bimetallic-upgrade",
  name: "Bi-metallic Screw Barrel Upgrade",
  category: "Extruder Addons",
  machineTypes: ["mono", "aba", "3layer", "5layer"],
  image: "/images/Acessories/bimetallic_sb.jpg",
  cardDesc: "Upgrade to premium wear-resistant Bi-metallic screw and barrel.",
  price: 0,
  isDynamic: true,
  techDesc: {
    "Material": "Bi-metallic screw and barrel",
    "Application": "Suitable for abrasive materials like CaCO3, Carbon Black, etc.",
    "Benefit": "Enhanced life and consistent melt quality over time."
  }
};
