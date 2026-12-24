/** Numbers that look random and are the same for the same seed. Not for secrets. */
export interface Random {
  /** A whole number from `min` to `max`, both included. */
  int(min: number, max: number): number;
  chance(share: number): boolean;
  pick<T>(list: readonly [T, ...T[]]): T;
  /** In the form of a UUIDv4, which the `id` columns have by default. */
  uuid(): string;
}

const TWO_TO_32 = 2 ** 32;

/** Mulberry32: small, quick, and good enough to spread test data. */
export function createRandom(seed: number): Random {
  let state = seed;
  const next32 = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return (mixed ^ (mixed >>> 14)) >>> 0;
  };
  const int = (min: number, max: number) =>
    min + Math.floor((next32() / TWO_TO_32) * (max - min + 1));
  return {
    int,
    chance: (share) => next32() / TWO_TO_32 < share,
    pick: (list) => list[int(0, list.length - 1)] ?? list[0],
    uuid: () => {
      const hex = Array.from({ length: 4 }, () => next32().toString(16).padStart(8, "0")).join("");
      const variant = "89ab"[int(0, 3)];
      const parts = [
        hex.slice(0, 8),
        hex.slice(8, 12),
        `4${hex.slice(13, 16)}`,
        `${variant}${hex.slice(17, 20)}`,
        hex.slice(20),
      ];
      return parts.join("-");
    },
  };
}
