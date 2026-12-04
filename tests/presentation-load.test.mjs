import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClosingData } from '../src/js/presentation-load.mjs';

const period = { p_ano: '2026', p_mes: '11' };
const data = { meta: { curr: { ano: 2026, mes: 11 } } };
const timeout = { code: '57014', message: 'canceling statement due to statement timeout' };

test('first statement timeout retries the same month without a reload', async () => {
  const attempts = [];
  let retries = 0;
  const result = await loadClosingData(async (...args) => {
    attempts.push(args);
    return attempts.length === 1 ? { error: timeout } : { data };
  }, period, () => retries++);
  assert.equal(result, data);
  assert.equal(retries, 1);
  assert.deepEqual(attempts, Array(2).fill(['get_closing_presentation_data', period]));
});

test('two timeouts surface the error rather than looping', async () => {
  let attempts = 0;
  await assert.rejects(loadClosingData(async () => {
    attempts++;
    throw timeout;
  }, period), error => error === timeout);
  assert.equal(attempts, 2);
});

test('authorization errors and empty results do not retry', async () => {
  let attempts = 0;
  const denied = { code: '42501', message: 'Acesso aprovado necessário.' };
  await assert.rejects(loadClosingData(async () => {
    attempts++;
    return { error: denied };
  }, period), error => error === denied);
  await assert.rejects(loadClosingData(async () => {
    attempts++;
    return { data: {} };
  }, period), /Nenhum dado encontrado/);
  assert.equal(attempts, 2);
});
