// "Round up" on the summary page: lifts the basic and final machine prices to the next whole step.
// The quote stores a level (0 = off, 1-3), not an amount, so the same choice still makes sense if the
// customer is switched between domestic (rupees) and export (dollars).

export const ROUND_STEPS = { INR: [1000, 10000, 100000], USD: [100, 500, 1000] };
export const DEFAULT_ROUND_LEVEL = 2;

export const roundSteps = (currency) => ROUND_STEPS[currency === "USD" ? "USD" : "INR"];

export const cleanRoundLevel = (value) => {
  const n = Number(value);
  return n === 1 || n === 2 || n === 3 ? n : 0;
};

export const roundStepFor = (level, currency) => roundSteps(currency)[cleanRoundLevel(level) - 1] || 0;

// Rounds what the screen shows (whole rupees/dollars), so a price that already reads as a round figure never moves.
export function roundUpTo(amount, step) {
  if (!step || !(amount > 0)) return amount;
  return Math.ceil(Math.round(amount) / step) * step;
}

// What one optional line costs the customer: price x qty with its own markup and discount, in the quote's currency,
// rounded up when a step is given (the bank price summary rounds every line, so its total is round and still adds up).
export function lineAmount(item, { toDisplay = (v) => v, step = 0 } = {}) {
  const adjusted = (Number(item.price) || 0) * (item.qty || 1) * (1 + (item.markup || 0) / 100) * (1 - (item.discount || 0) / 100);
  return roundUpTo(Math.round(toDisplay(adjusted)), step);
}
