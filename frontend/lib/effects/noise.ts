/**
 * Get a number from 0 to 1 that looks random, but is always the same for a given seed.
 */
export function noise(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
