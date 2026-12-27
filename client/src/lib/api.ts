// Production serves the app and the API from one domain unless VITE_API_URL says otherwise.
export const API = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? window.location.origin : "http://localhost:4000");

let token = "";
export const getToken = () => token;

export class ApiError extends Error {
  constructor(message: string, public status: number, public data: any) {
    super(message);
  }
}

async function raw(path: string, method: string, body?: unknown) {
  const form = body instanceof FormData;
  return fetch(`${API}/api${path}`, {
    method,
    credentials: "include",
    headers: {
      "x-requested-with": "blocklance",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body && !form ? { "content-type": "application/json" } : {}),
    },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
}

let refreshing: Promise<any> | null = null;

/** Rotates the access token using the HTTP-only refresh cookie. */
export function refreshSession() {
  refreshing ??= raw("/auth/refresh", "POST")
    .then(async (r) => {
      if (!r.ok) return null;
      const data = await r.json();
      token = data.accessToken;
      return data.user;
    })
    .finally(() => (refreshing = null));
  return refreshing;
}

export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res = await raw(path, method, body);
  if (res.status === 401 && !path.startsWith("/auth/") && (await refreshSession())) res = await raw(path, method, body);
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.blob();
  if (!res.ok) throw new ApiError((data as any).error || "Request failed", res.status, data);
  if ((data as any).accessToken) token = (data as any).accessToken;
  return data as T;
}

export const clearToken = () => (token = "");

export async function download(path: string, filename: string) {
  const res = await raw(path, "GET");
  if (!res.ok) throw new Error("Download failed");
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement("a"), { href: url, download: filename }).click();
  URL.revokeObjectURL(url);
}
