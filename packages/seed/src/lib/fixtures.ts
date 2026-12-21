// Double round-robin schedule using the circle (polygon) method, with
// Berger-style home/away alternation: team n-1 stays fixed while the others
// rotate. No club has more than 3 home or away games in a row.

/**
 * Returns 2*(n-1) rounds of [home, away] index pairs for n teams (n even).
 * The second half mirrors the first with home/away swapped.
 */
export function doubleRoundRobin(n: number): [number, number][][] {
  if (n % 2 !== 0) throw new Error('team count must be even');
  const rounds: [number, number][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const pairs: [number, number][] = [];
    for (let i = 0; i < n / 2; i++) {
      let home = (r + i) % (n - 1);
      let away = i === 0 ? n - 1 : (n - 1 - i + r) % (n - 1);
      const swap = i === 0 ? r % 2 === 1 : i % 2 === 1;
      if (swap) [home, away] = [away, home];
      pairs.push([home, away]);
    }
    rounds.push(pairs);
  }
  const second = rounds.map((pairs) => pairs.map(([h, a]) => [a, h] as [number, number]));
  return [...rounds, ...second];
}
