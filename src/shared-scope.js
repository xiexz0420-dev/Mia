// Poll only view-filter metadata. Fetch aggregate values when that metadata changes
// or when the host reports new source data. Never enumerate records.
export function attachSharedScope({ getFilter, getAggregate }, { onData, onError }, { schedule = setInterval, unschedule = clearInterval, now = Date.now } = {}) {
  let signature;
  let pending = null;
  let lastRead = -Infinity;
  let stopped = false;

  function refresh(force = false) {
    if (stopped) return Promise.resolve();
    // Preview requests can also generate host notifications. Do not feed those
    // notifications back into an endless aggregate-request loop.
    if (pending || (force && now() - lastRead < 1000)) return pending || Promise.resolve();
    pending = (async () => {
      const filter = await getFilter();
      const next = JSON.stringify(filter);
      // The minute refresh also covers source changes whose host notification
      // arrived while a previous request was still running.
      if (force || next !== signature || now() - lastRead >= 60000) {
        const data = await getAggregate(filter);
        if (!stopped) { signature = next; lastRead = now(); onData(data); }
      }
    })().catch(() => { if (!stopped) onError(); }).finally(() => { pending = null; });
    return pending;
  }

  const timer = schedule(() => refresh(), 5000);
  return {
    refresh,
    dispose() { stopped = true; unschedule(timer); },
  };
}

export function withLiveViewFilter(conditions, filter) {
  return conditions.map(condition => ({
    ...condition,
    // Express the current view conditions explicitly. The host can otherwise
    // retain a previously captured view range without issuing a data event.
    dataRange: { type: 'ALL', filterInfo: filter || { conjunction: 'and', conditions: [] } },
  }));
}
