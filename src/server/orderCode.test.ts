import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOrderCode } from './orderCode.ts';

test('orders committed at the same instant have distinct codes', () => {
  const time = new Date('2026-12-06T06:04:00Z');
  assert.equal(formatOrderCode(time, 101), 'HSL-261206-R101');
  assert.equal(formatOrderCode(time, 102), 'HSL-261206-R102');
});

test('order codes change date at midnight in the restaurant timezone', () => {
  assert.equal(formatOrderCode(new Date('2026-12-08T15:59:59Z'), 84), 'HSL-261208-R84');
  assert.equal(formatOrderCode(new Date('2026-12-08T16:00:00Z'), 85), 'HSL-261209-R85');
});
