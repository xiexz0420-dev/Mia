// Listen only to host aggregate/configuration events. Never poll raw records.
export function attachViewData(host, { onConfig, onData, onError }, { requestTimeoutMs = 10000 } = {}) {
  let version = 0;
  let stopped = false;
  let configVersion = 0;
  let configuring = false;
  let configQueue = Promise.resolve();
  let pending = false;
  let refreshAfterCurrent = false;

  function readData() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('aggregate request timeout')), requestTimeoutMs);
      host.getData().then(data => { clearTimeout(timer); resolve(data); }, error => { clearTimeout(timer); reject(error); });
    });
  }

  async function refresh(afterConfig = false) {
    if (stopped) return;
    if (pending) {
      refreshAfterCurrent ||= afterConfig;
      if (afterConfig) ++version;
      return;
    }
    pending = true;
    const requested = ++version;
    try {
      let data;
      for (let attempt = 0; attempt < 2; attempt++) {
        try { data = await readData(); break; }
        catch (error) { if (stopped || requested !== version) return; if (attempt) throw error; }
      }
      if (!stopped && requested === version) onData(data);
    } catch (error) {
      if (!stopped && requested === version) onError(error);
    } finally {
      pending = false;
      if (refreshAfterCurrent && !stopped) { refreshAfterCurrent = false; refresh(); }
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
      await refresh(true);
    }).catch(error => {
      if (!stopped && requested === configVersion) {
        configuring = false;
        onError(error);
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
