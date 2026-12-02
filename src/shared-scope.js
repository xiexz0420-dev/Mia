// Poll only view-filter metadata. Fetch aggregate values when that metadata changes
// or when the host reports new source data. Never enumerate records.
export function attachSharedScope({ getFilter, getAggregate }, { onData, onError }, { schedule = setInterval, unschedule = clearInterval } = {}) {
  let signature;
  let pending = null;
  let forceAgain = false;
  let stopped = false;

  function refresh(force = false) {
    if (stopped) return Promise.resolve();
    if (pending) { forceAgain ||= force; return pending; }
    pending = (async () => {
      let mustRead = force;
      do {
        forceAgain = false;
        const filter = await getFilter();
        const next = JSON.stringify(filter);
        if (mustRead || next !== signature) {
          const data = await getAggregate(filter);
          if (!stopped) { signature = next; onData(data); }
        }
        mustRead = forceAgain;
      } while (!stopped && forceAgain);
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
