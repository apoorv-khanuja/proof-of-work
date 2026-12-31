import test from "node:test";
import assert from "node:assert/strict";
import { attackerSuccess, attackerSuccessExact, catchUpChance, closestGapChances, confirmationsFor, countClosest, countWins, runRace } from "../../site/js/lib/race.js";
import { createRng } from "../../site/js/lib/rng.js";

// Bitcoin whitepaper, section 11, as printed.
const TABLE = {
  0.1: {
    0: "1.0000000", 1: "0.2045873", 2: "0.0509779", 3: "0.0131722", 4: "0.0034552", 5: "0.0009137",
    6: "0.0002428", 7: "0.0000647", 8: "0.0000173", 9: "0.0000046", 10: "0.0000012",
  },
  0.3: {
    0: "1.0000000", 5: "0.1773523", 10: "0.0416605", 15: "0.0101008", 20: "0.0024804", 25: "0.0006132",
    30: "0.0001522", 35: "0.0000379", 40: "0.0000095", 45: "0.0000024", 50: "0.0000006",
  },
};

test("the whitepaper's table, to its seven printed decimals", () => {
  for (const [q, rows] of Object.entries(TABLE)) {
    for (const [z, want] of Object.entries(rows)) {
      assert.equal(attackerSuccess(Number(q), Number(z)).toFixed(7), want, `q=${q} z=${z}`);
    }
  }
});

test("the whitepaper's list for P below 0.1%", () => {
  const list = [[0.1, 5], [0.15, 8], [0.2, 11], [0.25, 15], [0.3, 24], [0.35, 41], [0.4, 89], [0.45, 340]];
  for (const [q, z] of list) assert.equal(confirmationsFor(q, 0.001), z, `q=${q}`);
  assert.equal(confirmationsFor(0.5, 0.001), Infinity);
});

test("the turned-round sum equals the paper's own form", () => {
  for (const q of [0.05, 0.2, 0.35, 0.45, 0.49]) {
    for (const z of [1, 3, 6, 12]) {
      const p = 1 - q;
      const mean = (z * q) / p;
      let sum = 1;
      let poisson = Math.exp(-mean);
      for (let k = 0; k <= z; k++) {
        if (k) poisson *= mean / k;
        sum -= poisson * (1 - (q / p) ** (z - k));
      }
      assert.ok(Math.abs(attackerSuccess(q, z) - sum) < 1e-12);
    }
  }
});

test("catching up: (q/p)^z below half the power, certain from half up", () => {
  assert.ok(Math.abs(catchUpChance(0.1, 2) - 1 / 81) < 1e-15);
  assert.equal(catchUpChance(0.5, 40), 1);
  assert.equal(catchUpChance(0.1, 0), 1);
  assert.equal(attackerSuccess(0.55, 12), 1);
  assert.equal(attackerSuccess(0, 3), 0);
});

test("very small chances stay positive and keep falling", () => {
  let last = 1;
  for (let z = 1; z <= 12; z++) {
    const chance = attackerSuccess(0.01, z);
    assert.ok(chance > 0 && chance < last / 10);
    last = chance;
  }
});

test("the exact race agrees with a direct walk over every block", () => {
  // Independent check: follow the odds of each (honest, attacker) count block by block.
  const walk = (q, z) => {
    let row = [1]; // chance of k attacker blocks when the honest chain reaches h
    for (let h = 0; h < z; h++) {
      const next = [];
      let arriving = 0;
      for (let k = 0; k < 400; k++) {
        arriving = (row[k] ?? 0) + arriving * q;
        next.push(arriving * (1 - q));
      }
      row = next;
    }
    return row.reduce((sum, chance, k) => sum + chance * catchUpChance(q, z - k), 0);
  };
  for (const [q, z] of [[0.1, 1], [0.1, 6], [0.3, 6], [0.45, 12]]) {
    const exact = attackerSuccessExact(q, z);
    assert.ok(Math.abs(exact - walk(q, z)) < 1e-12, `q=${q} z=${z}`);
  }
  // What the page says in "Numbers and sources": 0.059% here against the paper's 0.024%.
  assert.equal((attackerSuccessExact(0.1, 6) * 100).toFixed(3), "0.059");
  assert.equal((attackerSuccess(0.1, 6) * 100).toFixed(3), "0.024");
  // One block deep it is simply 2q.
  assert.ok(Math.abs(attackerSuccessExact(0.1, 1) - 0.2) < 1e-12);
});

test("simulated races land near the paper's formula", () => {
  for (const [q, z] of [[0.1, 1], [0.1, 3], [0.3, 6], [0.45, 6]]) {
    const runs = 40_000;
    const chance = attackerSuccess(q, z);
    const spread = Math.sqrt((chance * (1 - chance)) / runs);
    const share = countWins(createRng(42), q, z, runs) / runs;
    assert.ok(Math.abs(share - chance) < 4 * spread, `q=${q} z=${z}: ${share} against ${chance}`);
  }
  assert.equal(countWins(createRng(1), 0.5, 6, 300), 300);
  assert.equal(countWins(createRng(1), 0.55, 12, 300), 300);
});

test("a recorded race adds up to its result", () => {
  const rng = createRng(5);
  for (let i = 0; i < 200; i++) {
    const record = [];
    const { won, headStart } = runRace(rng, 0.4, 4, record);
    const attacker = headStart + record.filter((x) => x === 1).length;
    const honest = 4 + record.filter((x) => x === 0).length;
    assert.equal(attacker >= honest, won);
  }
});

test("the fuller sum equals Grunspan and Perez-Marco's closed form, I_4pq(z, 1/2)", () => {
  // The regularized incomplete beta function from its definition. With t = 1 - u^2 the integral of
  // t^(z-1) (1-t)^(-1/2) from 0 to x becomes 2 (1-u^2)^(z-1) for u from sqrt(1-x) to 1. Simpson's rule.
  const area = (from, z) => {
    const n = 20_000;
    const h = (1 - from) / n;
    let sum = 0;
    for (let i = 0; i <= n; i++) sum += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * (1 - (from + i * h) ** 2) ** (z - 1);
    return (sum * h) / 3;
  };
  for (const q of [0.01, 0.1, 0.3, 0.45, 0.49]) {
    for (const z of [1, 2, 6, 12]) {
      const beta = area(Math.sqrt(1 - 4 * q * (1 - q)), z) / area(0, z);
      assert.ok(Math.abs(attackerSuccessExact(q, z) / beta - 1) < 1e-8, `q=${q} z=${z}`);
    }
  }
});

test("the fuller sum equals the form printed on the page, and can fall either side of the paper", () => {
  for (const [q, z] of [[0.1, 6], [0.3, 4], [0.45, 6]]) {
    const p = 1 - q;
    let ways = 1; // C(k+z-1, k)
    let sum = 1;
    for (let k = 0; k <= z; k++) {
      sum -= ways * (p ** z * q ** k - p ** k * q ** z);
      ways = (ways * (z + k)) / (k + 1);
    }
    assert.ok(Math.abs(attackerSuccessExact(q, z) - sum) < 1e-12);
  }
  assert.ok(attackerSuccessExact(0.1, 6) > attackerSuccess(0.1, 6));
  assert.ok(attackerSuccessExact(0.45, 6) < attackerSuccess(0.45, 6));
});

test("a race too long to finish is a win from half the power up, and a loss below it", () => {
  // No attacker blocks during the wait, then the two sides take turns for ever.
  const turns = () => {
    let n = 0;
    return () => (n++ === 0 ? 1 - 1e-9 : n % 2 ? 0.1 : 0.9);
  };
  const record = [];
  assert.deepEqual(runRace(turns(), 0.5, 6, record), { won: true, headStart: 0, closest: 0, behind: 6 });
  assert.equal(record.length, 200_000);
  assert.deepEqual(runRace(turns(), 0.49, 6), { won: false, headStart: 0, closest: 6, behind: 6 });
});

test("the closest gap is the smallest one in the recorded race, and 0 only for a win", () => {
  const rng = createRng(8);
  for (const [q, z] of [[0.1, 6], [0.3, 6], [0.45, 12]]) {
    for (let i = 0; i < 300; i++) {
      const record = [];
      const { won, headStart, closest } = runRace(rng, q, z, record);
      let gap = z - headStart;
      const gaps = [gap, ...record.map((attacker) => (gap += attacker ? -1 : 1))];
      assert.equal(closest, Math.max(0, Math.min(...gaps)));
      assert.equal(closest === 0, won);
    }
  }
});

test("races by closest gap: every race once, and as many at 0 as there are wins", () => {
  for (const [q, z] of [[0.1, 6], [0.3, 6], [0.45, 6], [0.55, 12]]) {
    const counts = countClosest(createRng(3), createRng(4), q, z, 1000);
    assert.equal(counts.length, z + 1);
    assert.equal(counts.reduce((a, b) => a + b), 1000);
    assert.equal(counts[0], countWins(createRng(3), q, z, 1000));
  }
});

/**
 * The closest gap worked out another way, with none of the formulas in race.js: spread the chances
 * over every gap, move them block by block, and set aside what reaches g. After `steps` blocks
 * nothing that is left can come back.
 */
function closestByWalking(q, z, steps = 900) {
  const within = Array.from({ length: z + 1 }, (_, g) => {
    let reached = 0;
    let row = new Float64Array(steps + z + 2); // row[d]: chance of being g + d blocks behind
    let head = Math.exp((-z * q) / (1 - q));
    let rest = 1;
    for (let k = 0; k < z - g; k++) {
      row[z - g - k] = head;
      rest -= head;
      head *= (z * q) / (1 - q) / (k + 1);
    }
    reached += rest;
    for (let n = 0; n < steps; n++) {
      const next = new Float64Array(row.length);
      for (let d = 1; d < row.length - 1; d++) {
        next[d - 1] += row[d] * q;
        next[d + 1] += row[d] * (1 - q);
      }
      reached += next[0];
      next[0] = 0;
      row = next;
    }
    return reached;
  });
  return within.map((chance, g) => chance - (within[g - 1] ?? 0));
}

test("the chance of each closest gap, against a walk over every block", () => {
  for (const [q, z] of [[0.05, 6], [0.1, 6], [0.2, 12], [0.3, 6]]) {
    const chances = closestGapChances(q, z);
    const walked = closestByWalking(q, z);
    assert.equal(chances.length, z + 1);
    chances.forEach((chance, g) => assert.ok(Math.abs(chance - walked[g]) < 1e-9, `q=${q} z=${z} gap ${g}: ${chance} against ${walked[g]}`));
    assert.ok(Math.abs(chances.reduce((a, b) => a + b) - 1) < 1e-12);
    assert.ok(Math.abs(chances[0] - attackerSuccess(q, z)) < 1e-15);
  }
  assert.deepEqual(closestGapChances(0.5, 3), [1, 0, 0, 0]);
  assert.deepEqual(closestGapChances(0.1, 0), [1]);
});

test("races by closest gap follow those chances, to within 3%", () => {
  // Calling a race off early without the last gain puts the 5% case 6% out and the 20% case 23%.
  const runs = 200_000;
  for (const q of [0.05, 0.1, 0.2, 0.3]) {
    for (const z of [6, 12]) {
      const counts = countClosest(createRng(12), createRng(13), q, z, runs);
      closestGapChances(q, z).forEach((chance, g) => {
        const share = counts[g] / runs;
        const words = `q=${q} z=${z} gap ${g}: ${share} against ${chance}`;
        const spread = Math.sqrt((chance * (1 - chance)) / runs);
        assert.ok(Math.abs(share - chance) < 4 * spread + 1 / runs, words);
        if (chance > 0.1) assert.ok(Math.abs(share / chance - 1) < 0.03, words);
      });
    }
  }
});

test("the wins and races of a seed stay as they were", () => {
  // Counted before the last gain was drawn. It comes from a second generator, so none may move.
  for (const [seed, q, z, runs, wins] of [
    [42, 0.1, 1, 40_000, 8262], [42, 0.1, 3, 40_000, 531], [42, 0.3, 6, 40_000, 5428], [42, 0.45, 6, 40_000, 30_641],
    [3, 0.3, 6, 1000, 125], [3, 0.45, 6, 1000, 761],
  ]) {
    assert.equal(countWins(createRng(seed), q, z, runs), wins, `q=${q} z=${z}`);
    assert.equal(countClosest(createRng(seed), createRng(1), q, z, runs)[0], wins, `q=${q} z=${z}`);
  }
});
