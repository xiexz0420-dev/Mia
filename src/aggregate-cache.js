// Short-lived aggregate reuse only: no source records, storage, or network.
export function createAggregateCache(query, { now = Date.now, ttlMs = 30000, maxEntries = 8, locks, channel } = {}) {
  const values = new Map();
  const pending = new Map();
  let closed = false;
  function save(key, data, at) {
    if (closed) return;
    values.delete(key);
    values.set(key, { data, at });
    while (values.size > maxEntries) values.delete(values.keys().next().value);
  }
  if (channel) channel.onmessage = ({ data: message }) => {
    if (message?.type === 'lookup' && typeof message.key === 'string') {
      const entry = cached(message.key);
      if (entry) channel.postMessage({ type: 'aggregate', key: message.key, ...entry });
      return;
    }
    if (message?.type === 'aggregate' && typeof message.key === 'string' && Number.isFinite(message.at) && message.at <= now() && now() - message.at < ttlMs) save(message.key, message.data, message.at);
  };
  function cached(key) {
    const entry = values.get(key);
    return entry && now() - entry.at < ttlMs ? entry : null;
  }
  async function run(conditions) {
    const key = JSON.stringify(conditions);
    const hit = cached(key);
    if (hit) return hit.data;
    if (pending.has(key)) return pending.get(key);
    const task = async () => {
      // A sibling card may have completed this scope while we held the queue.
      // Give its response an event turn before issuing another host RPC.
      if (locks && channel) {
        channel.postMessage({ type: 'lookup', key });
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      const fresh = cached(key);
      if (fresh) return fresh.data;
      const data = await query(conditions);
      const at = now();
      save(key, data, at);
      if (!closed) channel?.postMessage({ type: 'aggregate', key, data, at });
      return data;
    };
    let started = false;
    const shared = async () => {
      if (!locks || !channel) return task();
      try { return await locks.request(`nn-aggregate:${channel.name}:${key}`, () => { started = true; return task(); }); }
      catch (error) { if (started) throw error; return task(); }
    };
    const request = Promise.resolve().then(shared).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  }
  return { query: run, dispose() { closed = true; channel?.close(); values.clear(); } };
}

export function aggregateErrorMessage(error) {
  const message = String(error?.message || error || '');
  if (/timeout|timed out|超时/i.test(message)) return '飞书响应超时，正在自动重试（E_TIMEOUT）';
  if (/permission|forbidden|denied|权限|授权/i.test(message)) return '飞书访问被拒绝，请检查组件授权（E_ACCESS）';
  if (/缺少|配置|字段不完整|未找到专用/.test(message)) return '组件配置不完整，请检查字段设置（E_CONFIG）';
  return '读取暂时失败，正在自动重试（E_READ）';
}
