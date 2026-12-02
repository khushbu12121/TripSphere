// Thin fetch client: same-origin /api (proxied to Express), in-memory access token,
// one transparent refresh on 401 using the httpOnly refresh cookie.
export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  requestId?: string;
  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

let accessToken: string | null = null;
export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;

let refreshing: Promise<boolean> | null = null;
export async function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch("/api/v1/auth/refresh", { method: "POST", credentials: "include" })
      .then(async (r) => {
        if (!r.ok) { accessToken = null; return false; }
        const j = await r.json();
        accessToken = j.data.accessToken;
        return true;
      })
      .catch(() => false)
      .finally(() => { setTimeout(() => { refreshing = null; }, 0); });
  }
  return refreshing;
}

type Opts = { method?: string; body?: unknown; headers?: Record<string, string>; retry?: boolean };

export async function apiFull<T = unknown>(path: string, opts: Opts = {}): Promise<{ data: T; meta?: any; status: number }> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method: opts.method || "GET", headers, credentials: "include", body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  } catch {
    throw new ApiError(0, "NETWORK", "Can't reach TripSphere. Check your connection and try again.");
  }
  if (res.status === 401 && opts.retry !== false && !path.startsWith("/auth/")) {
    if (await refreshSession()) return apiFull<T>(path, { ...opts, retry: false });
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.success === false) {
    const e = json?.error || {};
    throw new ApiError(res.status, e.code || "ERROR", e.message || `Request failed (${res.status})`, e.details, json?.requestId);
  }
  return { data: json.data as T, meta: json.meta, status: res.status };
}

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  return (await apiFull<T>(path, opts)).data;
}

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length)) p.set(k, Array.isArray(v) ? v.join(",") : String(v)); });
  const s = p.toString();
  return s ? `?${s}` : "";
};
