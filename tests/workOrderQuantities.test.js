import test from 'node:test';
import assert from 'node:assert/strict';
import { getConsumedQuantityItems } from '../src/utils/workOrderQuantities.js';

test('uses the saved consumed total when an older bill has no quantity breakdown', () => {
  const workOrder = {
    quantityItems: [{ quantityType: 'Fitter', quantity: 1200 }],
    lineItems: [],
    consumedQuantity: 573,
    bills: [{ quantity: 573, quantityItems: [], lineItems: [] }],
  };

  assert.deepEqual(getConsumedQuantityItems(workOrder), [
    { quantityType: 'Fitter', quantity: 573 },
  ]);
});

test('uses bill details without counting the server total twice', () => {
  const workOrder = {
    quantityItems: [{ quantityType: 'Fitter', quantity: 1200 }],
    lineItems: [],
    consumedQuantity: 573,
    bills: [{
      quantity: 573,
      quantityItems: [{ quantityType: 'Fitter', quantity: 573 }],
    }],
  };

  assert.deepEqual(getConsumedQuantityItems(workOrder), [
    { quantityType: 'Fitter', quantity: 573 },
  ]);
});
