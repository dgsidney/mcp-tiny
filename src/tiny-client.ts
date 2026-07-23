/**
 * Cliente HTTP (read-through) para a API v3 do Tiny ERP.
 *
 * Docs/Swagger: https://erp.tiny.com.br/public-api/v3/swagger/index.html
 * API base: https://api.tiny.com.br/public-api/v3
 *
 * Modelo de auth (multi-tenant gerenciado pelo chamador): o app/dev já possui o
 * access_token OAuth 2.0 do cliente e o envia no header. O MCP só usa o token para
 * chamar a API — nunca renova (a renovação/rotação fica com quem é dono do token).
 */

export const TINY_API_BASE = "https://api.tiny.com.br/public-api/v3";

export interface TinyRequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
}

/** Função que executa uma requisição à API do Tiny com um access_token já válido. */
export type TinyRequester = (
  method: string,
  path: string,
  opts?: TinyRequestOptions,
) => Promise<unknown>;

/** Cria um requester vinculado a um access_token (pass-through, sem refresh). */
export function createRequester(accessToken: string): TinyRequester {
  return async (method, path, opts = {}) => {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(TINY_API_BASE + normalized);
    if (opts.query) {
      for (const [key, value] of Object.entries(opts.query)) {
        if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    };
    let payload: string | undefined;
    if (opts.body !== undefined && method !== "GET" && method !== "DELETE") {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(opts.body);
    }

    const res = await fetch(url.toString(), { method, headers, body: payload });
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      throw new Error(`Tiny API ${method} ${normalized} -> ${res.status}: ${text}`);
    }
    return data;
  };
}
