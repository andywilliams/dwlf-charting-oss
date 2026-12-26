const SMALL_PRICE_FIGURES = 4;
const MOST_DECIMALS = 12;
/** Under this a value is what floating point left of a zero, not a price. */
const NEXT_TO_NOTHING = 1e-9;

/** Decimals a price needs: two from 1 up, and below 1 enough for four significant figures. */
const decimalsFor = (price: number): number => {
  const size = Math.abs(price);
  if (!(size >= NEXT_TO_NOTHING && size < 1)) return 2;
  return SMALL_PRICE_FIGURES - 1 - Math.floor(Math.log10(size));
};

/** One price, on its own: 101.50, 0.002165. */
export const formatPriceLabel = (price: number): string => price.toFixed(decimalsFor(price));

/** A price read off a scale, to the decimals the largest price on it is written with. */
export const formatOnScale = (price: number, largest: number): string => price.toFixed(decimalsFor(largest));

/** The height of a price range, to the decimals its prices are written with. */
export const formatRangeLabel = (from: number, to: number): string => (
  formatOnScale(Math.abs(to - from), Math.max(Math.abs(from), Math.abs(to)))
);

/** Decimals that write every tick of an axis exactly: at least two, and all ticks alike. */
export const tickDecimals = (ticks: number[]): number => {
  const largest = Math.max(...ticks.map(Math.abs));
  const isExact = (decimals: number) => ticks.every(tick => Math.abs(Number(tick.toFixed(decimals)) - tick) < largest * 1e-9);
  let decimals = 2;
  while (decimals < MOST_DECIMALS && !isExact(decimals)) decimals += 1;
  return decimals;
};
