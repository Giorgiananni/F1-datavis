export * as d3 from "https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm";
export * as Plot from "https://cdn.jsdelivr.net/npm/@observablehq/plot@0.6.16/+esm";

// FastF1 track status codes shown as shaded bands ("VSC ending" counts as VSC)
export const NEUTRALISATION = {
  "4": { name: "Safety car", color: "#f5c85a" },
  "6": { name: "VSC", color: "#fbe7ad" },
  "7": { name: "VSC", color: "#fbe7ad" },
  "5": { name: "Red flag", color: "#f1a19b" },
};

// Only the latest call draws: results that arrive after a newer selection are dropped.
export function latestOnly(update) {
  let token = 0;
  return async (state) => {
    const mine = ++token;
    await update(state, () => mine === token);
  };
}
