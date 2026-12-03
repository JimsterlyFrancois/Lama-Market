const DEFAULT_RETRY_DELAYS = [400, 1200];

export function isTransientLoadError(error) {
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  if (status === 401 || status === 403) return false;
  if (status >= 400 && status < 500) return status === 408 || status === 425 || status === 429;
  return true;
}

export async function retryTransientRequest(operation, { delays = DEFAULT_RETRY_DELAYS } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= delays.length || !isTransientLoadError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(delays[attempt]) || 0)));
    }
  }
  throw lastError;
}

export async function mapWithConcurrency(items, worker, concurrency = 3) {
  const values = Array.from(items || []);
  if (!values.length) return [];

  const results = new Array(values.length);
  const limit = Math.max(1, Math.min(values.length, Math.floor(Number(concurrency)) || 1));
  let nextIndex = 0;

  await Promise.all(Array.from({ length: limit }, async () => {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(values[index], index);
    }
  }));

  return results;
}
