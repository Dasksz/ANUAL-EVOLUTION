import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestExpenseSync } from '../src/js/expenses.mjs';

function fake(...results) {
    const calls = [];
    return {calls, rpc(name, args) {
        calls.push([name, args]);
        return Promise.resolve(results.shift());
    }};
}

test('manual refresh waits through queue and execution before reporting success', async () => {
    const client = fake({data:{id:'request-1',status:'queued'}}, {data:'running'}, {data:'done'});
    const reports = [];
    assert.equal(await requestExpenseSync(client, {intervalMs:0, report:s=>reports.push(s)}), 'done');
    assert.deepEqual(client.calls, [
        ['request_evolution_expense_sync', undefined],
        ['get_evolution_expense_sync', {p_id:'request-1'}],
        ['get_evolution_expense_sync', {p_id:'request-1'}],
    ]);
    assert.deepEqual(reports, ['queued','running']);
});

test('timeout leaves the request queued; failures are not successes', async () => {
    const client = fake({data:{id:'request-1',status:'queued'}});
    assert.equal(await requestExpenseSync(client, {maxWaitMs:0}), 'pending');
    assert.equal(client.calls.length, 1);
    await assert.rejects(requestExpenseSync(fake({data:{id:'request-1',status:'failed'}})), /não concluiu/);
});

test('leaving the panel cancels polling without submitting another request', async () => {
    const controller = new AbortController();
    const client = fake({data:{id:'request-1',status:'queued'}});
    await assert.rejects(requestExpenseSync(client, {
        signal: controller.signal, intervalMs:0, report:()=>controller.abort(),
    }), {name:'AbortError'});
    assert.equal(client.calls.length, 1);
});
