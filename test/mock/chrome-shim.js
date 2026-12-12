// Lets the real extension content scripts run on a normal page served by `serve --dev`:
// instead of going through the extension's background script, captions go straight to /api/ingest.
(() => {
  const runtime = {
    lastError: undefined,
    sendMessage(message, callback) {
      if (message?.type !== 'captions') return;
      fetch('/api/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message.payload) })
        .then((res) => res.json())
        .then(
          (data) => callback?.(data),
          () => callback?.(),
        );
    },
  };
  window.chrome = Object.assign(window.chrome || {}, { runtime });
})();
