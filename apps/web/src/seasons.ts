/** "2026-27" for the season that ends in 2027. */
export const seasonName = (season: number) =>
  `${season - 1}-${String(season % 100).padStart(2, "0")}`;
