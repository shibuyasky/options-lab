// One owner per independent read. Invalidate before aborting, including during debounce.
export function latestRequest() {
  let seq = 0, controller;
  function cancel() {
    seq++;
    controller?.abort();
    controller = undefined;
  }
  function start(parent) {
    cancel();
    const id = seq;
    controller = new AbortController();
    const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
    const current = () => id === seq && !signal.aborted;
    return {signal, current, ignore: error => !current() || error?.name === 'AbortError'};
  }
  return {start, cancel};
}

export function pause(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', abort, {once:true});
  });
}

// Read-only JSON. Never replay a mutation or an ordinary client error.
export async function readJson(url, request, onLimit) {
  const {signal} = request;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch(url, {signal});
      if (response.ok) return await response.json();
      const error = new Error('HTTP ' + response.status);
      error.status = response.status;
      error.retryAfter = Number(response.headers.get('Retry-After'));
      throw error;
    } catch (error) {
      if (request.ignore(error) || attempt || (error.status && error.status < 500 && error.status !== 429)) throw error;
      if (error.status === 429) onLimit?.();
      await pause(error.status === 429 ? Math.max(250, (error.retryAfter || 1) * 1000) : 250, signal);
    }
  }
}
