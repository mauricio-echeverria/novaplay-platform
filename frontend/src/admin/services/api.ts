/** Cliente del Control Center: cookie HttpOnly (la envía el navegador) + token CSRF en las acciones que cambian estado. */
let csrf: string | null = null;
const listeners = new Set<() => void>();

export const setCsrf = (t: string | null) => {
  csrf = t;
};
export const onUnauthorized = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export class AdminApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function adminFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
  let res: Response;
  try {
    res = await fetch(`/api/admin${path}`, { method, headers, credentials: 'same-origin', body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  } catch {
    throw new AdminApiError(0, 'NETWORK', 'No se pudo conectar con el servidor.');
  }
  if (!res.ok) {
    let code = 'ERROR';
    let message = `Error ${res.status}`;
    try {
      const j = (await res.json()) as { error?: { code?: string; message?: string } };
      code = j.error?.code ?? code;
      message = j.error?.message ?? message;
    } catch {
      /* cuerpo no JSON */
    }
    if (res.status === 401 && !path.startsWith('/auth/')) listeners.forEach((f) => f());
    throw new AdminApiError(res.status, code, message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const get = <T>(path: string) => adminFetch<T>(path);
export const put = <T>(path: string, body: unknown = {}) => adminFetch<T>(path, { method: 'PUT', body });
export const post = <T>(path: string, body: unknown = {}) => adminFetch<T>(path, { method: 'POST', body });
