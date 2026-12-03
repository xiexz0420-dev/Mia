import test from 'node:test';
import assert from 'node:assert/strict';
import { createAggregateCache, aggregateErrorMessage } from '../src/aggregate-cache.js';

test('simultaneous and retried requests for one scope reuse the underlying request', async () => {
  let finish;
  let calls = 0;
  const cache = createAggregateCache(() => { ++calls; return new Promise(resolve => { finish = resolve; }); });
  const a = cache.query(['A']);
  const b = cache.query(['A']);
  await Promise.resolve();
  finish([[12, 120, 24, 6]]);
  assert.deepEqual(await a, await b);
  assert.equal(calls, 1);
  cache.dispose();
});

test('different scopes never share values; returning within TTL reuses only that scope', async () => {
  let clock = 0;
  let calls = 0;
  const cache = createAggregateCache(async scope => { ++calls; return scope; }, { now: () => clock, ttlMs: 30 });
  assert.deepEqual(await cache.query(['A']), ['A']);
  assert.deepEqual(await cache.query(['B']), ['B']);
  assert.deepEqual(await cache.query(['A']), ['A']);
  assert.equal(calls, 2);
  clock = 31;
  await cache.query(['A']);
  assert.equal(calls, 3);
  cache.dispose();
});

test('rejected reads are not cached and a later successful retry recovers', async () => {
  let calls = 0;
  const cache = createAggregateCache(async () => { if (++calls === 1) throw Error('transient'); return [['recovered']]; });
  await assert.rejects(cache.query(['A']), /transient/);
  assert.deepEqual(await cache.query(['A']), [['recovered']]);
  assert.equal(calls, 2);
});

test('sibling metric cards share one aggregate using a source-scoped channel and lock', async () => {
  const peers = [];
  const channels = () => {
    const channel = { name: 'synthetic-control-row', postMessage(data) { for (const peer of peers) if (peer !== channel) queueMicrotask(() => peer.onmessage?.({ data })); }, close() {} };
    peers.push(channel);
    return channel;
  };
  let tail = Promise.resolve();
  const locks = { request(_key, task) { const result = tail.then(task); tail = result.catch(() => {}); return result; } };
  let calls = 0;
  const query = async () => { ++calls; return [[12, 120, 24, 6]]; };
  const cards = Array.from({ length: 3 }, () => createAggregateCache(query, { locks, channel: channels() }));
  const results = await Promise.all(cards.map(card => card.query(['same scope'])));
  assert.deepEqual(results, Array(3).fill([[12, 120, 24, 6]]));
  assert.equal(calls, 1);
  cards.forEach(card => card.dispose());
});

test('temporary failures and timeouts are not labelled as permission errors', () => {
  assert.match(aggregateErrorMessage(Error('aggregate request timeout')), /E_TIMEOUT/);
  assert.match(aggregateErrorMessage(Error('network')), /E_READ/);
  assert.match(aggregateErrorMessage(Error('permission denied')), /E_ACCESS/);
  assert.match(aggregateErrorMessage(Error('缺少字段')), /E_CONFIG/);
});

test('a browser that refuses Web Locks falls back to a local aggregate read', async () => {
  const channel = { name: 'synthetic', postMessage() {}, close() {} };
  const cache = createAggregateCache(async () => [['fallback']], { channel, locks: { request: async () => { throw Error('unsupported sandbox'); } } });
  assert.deepEqual(await cache.query(['A']), [['fallback']]);
  cache.dispose();
});
