// Community Sync's requests, with an end. One that is never answered used to hold the account's sync,
// and every later one, for as long as Spotify kept it open (issue #3981).

/** Community's sync routes stop themselves after 120 seconds, so no answer comes later than this. */
export const SYNC_ANSWER_MS = 150_000;
/** Resetting or combining a whole library: those routes stop after 300 seconds. */
export const LIBRARY_ANSWER_MS = 330_000;
/** An upload gets extra time for its size at this speed (about 0.13 Mbit/s), so a slow connection isn't cut off. */
const SLOW_UPLOAD_BYTES_PER_SECOND = 16_000;
/** An answer may take any time to arrive as long as some of it keeps coming. */
export const SYNC_STALL_MS = 60_000;

const LIBRARY_ROUTES = /\/api\/v2\/sync\/(replace|merge)$/;

export class SyncTimeoutError extends Error {
  constructor() {
    super("sync_timeout: Community took too long to answer");
    this.name = "SyncTimeoutError";
  }
}

function bodyBytes(body: BodyInit | null | undefined): number {
  if (typeof body === "string") return new TextEncoder().encode(body).byteLength;
  return body instanceof Uint8Array || body instanceof ArrayBuffer ? body.byteLength : body instanceof Blob ? body.size : 0;
}

export function syncAnswerMs(url: string, body?: BodyInit | null): number {
  return (LIBRARY_ROUTES.test(url) ? LIBRARY_ANSWER_MS : SYNC_ANSWER_MS) + Math.ceil(bodyBytes(body) / SLOW_UPLOAD_BYTES_PER_SECOND) * 1_000;
}

function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let at = 0;
  for (const part of parts) { bytes.set(part, at); at += part.byteLength; }
  return bytes;
}

/**
 * `fetch` that rejects when Community doesn't start answering in time, or stops part-way. The whole
 * answer is read before it returns: a cut-off answer must fail like a lost connection, never be
 * read as an empty one. Sending again is safe; Community saves a repeated batch once.
 */
export async function syncFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (error: Error) => void;
  const stopped = new Promise<never>((_resolve, reject) => { stop = reject; });
  stopped.catch(() => undefined);
  const within = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => { stop(new SyncTimeoutError()); controller.abort(); }, ms);
  };
  try {
    within(syncAnswerMs(url, init.body));
    const response = await Promise.race([fetch(url, { ...init, signal: controller.signal }), stopped]);
    if (!(response instanceof Response) || !response.body) return response;
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    const answer = (body: BodyInit | null) => new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
    try {
      for (;;) {
        within(SYNC_STALL_MS);
        const { done, value } = await Promise.race([reader.read(), stopped]);
        if (done) return answer(joined(parts));
        parts.push(value);
      }
    } catch (error) {
      // A refusal still counts without its details.
      if (!response.ok) return answer(null);
      throw error;
    }
  } finally {
    clearTimeout(timer);
  }
}
