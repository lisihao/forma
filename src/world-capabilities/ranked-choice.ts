/** A reusable bounded optimizer. The scene adapter supplies measured options.
 * ABI: enabled, idle value, required minimum, then (value, score, constraint)
 * triples. Only the host can apply a value, and only after checking the table. */
export const rankedChoice = {
  source: `if (n < 6 || (n - 3) % 3 != 0) { invalid; }
if (in[0] == 0) { emit(in[1]); }
let best = -1;
let value = 0;
for (let i = 3; i < n; i += 3) {
  if (in[i+2] >= in[2]) {
    let score = in[i+1] * 101 + in[i+2];
    if (score > best) {
      value = in[i];
      best = score;
    }
  }
}
if (best < 0) { infeasible; }
emit(value);`,
  cases: [
    { input: [1, 0, 42, -3, 25, 66, 7, 90, 30], expected: -3 },
    { input: [1, 0, 42, 5, 50, 66, 7, 50, 80], expected: 7 },
    { input: [0, 11, 95, 8, 73, 41], expected: 11 },
    { input: [1, 11, 95, 8, 73, 41], expected: 'infeasible' as const },
  ],
}
