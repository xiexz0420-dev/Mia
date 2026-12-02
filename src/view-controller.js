// Listen only to host aggregate/configuration events. Never poll raw records.
export function attachViewData(host, { onConfig, onData, onError }) {
  let version = 0;
  let stopped = false;
  let configVersion = 0;
  let configuring = false;
  let configQueue = Promise.resolve();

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
    if (!stopped && !configuring) onData(event.data);
  });
  const offConfig = host.onConfigChange(event => {
    if (stopped) return;
    const requested = ++configVersion;
    ++version;
    configuring = true;
    // Metadata-backed controls must finish rebuilding before their data arrives.
    // Serialize setup so a slower old configuration cannot replace a newer UI.
    configQueue = configQueue.then(async () => {
      if (stopped || requested !== configVersion) return;
      await onConfig(event.data);
      if (stopped || requested !== configVersion) return;
      configuring = false;
      await refresh();
    }).catch(() => {
      if (!stopped && requested === configVersion) {
        configuring = false;
        onError();
      }
    });
  });

  function dispose() {
    stopped = true;
    ++version;
    ++configVersion;
    offData();
    offConfig();
  }

  return { refresh, dispose };
}
