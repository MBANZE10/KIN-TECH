const test = require('node:test');
const assert = require('node:assert/strict');
const { roundMoney, totals } = require('../services/workflows');

test('totals rounds tax per line and returns exact invoice aggregates', () => {
  const result = totals([
    { quantity: 1, unitPrice: 899, taxRate: 16 },
    { quantity: 2, unitPrice: 24.9, taxRate: 16 }
  ]);
  assert.deepEqual(result, { subtotal: 948.8, taxTotal: 151.81, total: 1100.61 });
});

test('roundMoney handles binary floating-point currency values', () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
});
