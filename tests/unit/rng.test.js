import test from "node:test";
import assert from "node:assert/strict";
import { createRng, exponential, poisson } from "../../site/js/lib/rng.js";

const take = (rng, n) => Array.from({ length: n }, rng);

test("the same seed gives the same sequence and another seed does not", () => {
  assert.deepEqual(take(createRng(7), 50), take(createRng(7), 50));
  assert.notDeepEqual(take(createRng(7), 50), take(createRng(8), 50));
});

test("numbers are in [0, 1) and spread evenly over ten bins", () => {
  const bins = new Array(10).fill(0);
  for (const x of take(createRng(1), 100_000)) {
    assert.ok(x >= 0 && x < 1);
    bins[Math.floor(x * 10)]++;
  }
  // Chi-squared with 9 degrees of freedom: 27.9 is the 0.1% point.
  assert.ok(bins.reduce((sum, n) => sum + (n - 10_000) ** 2 / 10_000, 0) < 27.9);
});

test("exponential samples have the right mean and the right share beyond it", () => {
  const rng = createRng(2);
  const xs = Array.from({ length: 100_000 }, () => exponential(rng, 600));
  assert.ok(Math.abs(xs.reduce((a, b) => a + b) / xs.length - 600) < 8);
  assert.ok(Math.abs(xs.filter((x) => x > 600).length / xs.length - Math.exp(-1)) < 0.006);
  assert.ok(xs.every((x) => x >= 0 && Number.isFinite(x)));
});

test("Poisson counts have mean and variance equal to the mean asked for", () => {
  const rng = createRng(3);
  const xs = Array.from({ length: 50_000 }, () => poisson(rng, 2.5));
  const mean = xs.reduce((a, b) => a + b) / xs.length;
  const variance = xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length;
  assert.ok(Math.abs(mean - 2.5) < 0.04);
  assert.ok(Math.abs(variance - 2.5) < 0.08);
  assert.equal(poisson(rng, 0), 0);
});
