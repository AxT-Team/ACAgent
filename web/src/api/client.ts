import { tServer } from "../i18n";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, forPlugin = false): Promise<T> {
  if (import.meta.env.DEV && import.meta.env.VITE_MOCK === "1") {
    const { mockRequest } = await import("../mock");
    return mockRequest<T>(method, path, body);
  }
  // GETs carry no custom headers, so the sandboxed status page can read the
  // public API without a CORS preflight; the header guards mutations only.
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers:
      method === "GET"
        ? forPlugin
          ? { "X-Acagent-Plugin-Page": "1" }
          : undefined
        : {
            "Content-Type": body instanceof Blob ? "application/octet-stream" : "application/json",
            "X-Requested-With": "acserver",
          },
    body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
  });

  if (res.status === 204) {
    return undefined as T;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/api/auth")) {
      window.location.href = "/login";
    }
    throw new ApiError(res.status, tServer(data.error ?? res.statusText));
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  // A read made for a plugin page: the server answers it as it would a
  // read-only account, so credentials an administrator can see stay out.
  getForPlugin: <T>(path: string) => request<T>("GET", path, undefined, true),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  // upload sends a file as the raw request body
  upload: <T>(path: string, file: Blob) => request<T>("POST", path, file),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  del: (path: string) => request<void>("DELETE", path),
};
