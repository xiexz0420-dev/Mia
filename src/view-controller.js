// Listen only to host aggregate/configuration events. Never poll raw records.
export function attachViewData(host, { onConfig, onData, onError }) {
  let version = 0;
  let stopped = false;

  async function refresh() {
    const requested = ++version;
    try {
      const data = await host.getData();
      if (!stopped && requested === version) onData(data);
    } catch {
      if (!stopped && requested === version) onError();
    }
  }

  const offData = host.onDataChange(event => {
    ++version;
    if (!stopped) onData(event.data);
  });
  const offConfig = host.onConfigChange(event => {
    if (stopped) return;
    onConfig(event.data);
    refresh();
  });

  function dispose() {
    stopped = true;
    ++version;
    offData();
    offConfig();
  }

  return { refresh, dispose };
}
