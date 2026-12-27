/** Vigencia y cierre de una sesión de Arx. */

import type { Entitlement } from './plans.js';

export type Reason =
  | 'plan_expired'
  | 'logged_out'
  | 'session_expired'
  | 'blocked'
  | 'account_deleted'
  | 'wrong_user'
  | 'invalid_token'
  | 'arx_unavailable';

/** `until`: vencimiento conocido; nada se da por válido después. */
export type Verdict = { valid: true; until: number | null } | { valid: false; reason: Reason };

interface Server {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

type Request = (url: string, init?: RequestInit) => Promise<Response>;

function judge(body: Entitlement): Verdict {
  if (body.registered === false) return { valid: false, reason: 'account_deleted' };
  // Sin `session` el servidor no puede decir si hubo cierre: no se da por válida
  if (!body.session) return { valid: false, reason: 'arx_unavailable' };
  if (body.session !== 'ok') return { valid: false, reason: body.session };
  const organizations = body.organizations ?? [];
  if (body.sitePlan === null && organizations.length === 0) {
    return { valid: false, reason: 'plan_expired' };
  }
  const dates = [body.until, ...organizations.map((o) => o.until)].filter((d) => d !== null);
  return { valid: true, until: dates.length > 0 ? Math.max(...dates) : null };
}

/**
 * @param server datos del sitio
 * @param request transporte
 * @returns consulta de vigencia y cierre en Arx
 */
export function sessionApi(server: Server, request: Request) {
  const headers = () => {
    const credentials = btoa(`${server.clientId}:${server.clientSecret}`);
    return { authorization: `Basic ${credentials}` };
  };
  const endpoint = (path: string, query: Record<string, string>) => {
    const url = new URL(path, server.issuer);
    url.search = new URLSearchParams(query).toString();
    return url.toString();
  };

  return {
    /**
     * @param subject `sub` de Arx
     * @param sessionId `sid` de Arx
     * @returns si la sesión sigue vigente y con plan, o por qué no
     */
    async sessionStatus(subject: string, sessionId: string): Promise<Verdict> {
      const url = endpoint('/api/billing/entitlements', { sub: subject, sid: sessionId });
      const response = await request(url, { headers: headers() }).catch(() => null);
      if (!response?.ok) return { valid: false, reason: 'arx_unavailable' };
      const body: unknown = await response.json();
      return judge(body as Entitlement);
    },

    /**
     * Cierra en Arx la sesión de quien salió del sitio.
     * @param sessionId `sid` de Arx
     */
    async revokeSession(sessionId: string): Promise<void> {
      const url = endpoint('/api/sessions/revoke', { sid: sessionId });
      await request(url, { method: 'POST', headers: headers() }).catch(() => null);
    },
  };
}
