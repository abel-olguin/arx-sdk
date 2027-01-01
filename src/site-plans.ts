/** Planes consultados con el ID de usuario del sitio, sin guardar nada de Arx. */

import type { SiteEvent } from './events.js';
import { type Entitlement, effectivePlan } from './plans.js';

export type UserId = string | number;

export interface CompanyPlan {
  plan: string;
  name: string;
  until: number;
  renews: boolean;
  seats: number;
  role: 'owner' | 'member';
  /** Quien compró, como usuario de tu sitio; null si aún no entró con Arx. */
  ownerUserId: string | null;
}

export interface PlanInfo {
  /** false: ese usuario nunca entró con Arx. */
  linked: boolean;
  /** Clave de tu plan (`personal`, `business`…), o null si no paga en Arx. */
  plan: string | null;
  name: string | null;
  until: number | null;
  /** false: canceló; conserva el acceso hasta `until`. */
  renews: boolean;
  companies: CompanyPlan[];
}

export interface Changes {
  events: SiteEvent[];
  /** Guárdalo y pásalo en la siguiente llamada. */
  next: number;
  /** true: quedan más, vuelve a llamar. */
  more: boolean;
}

interface Server {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

type Request = (url: string, init?: RequestInit) => Promise<Response>;
type Answer = Entitlement & { linked?: boolean };

const CACHE_MS = 60_000;

const infoOf = (body: Answer): PlanInfo => ({
  linked: body.linked ?? false,
  plan: body.sitePlan,
  name: body.name ?? null,
  until: body.until,
  renews: body.renews ?? false,
  companies: (body.organizations ?? []).map((o) => ({
    plan: o.sitePlan,
    name: o.name ?? o.sitePlan,
    until: o.until,
    renews: o.renews ?? false,
    seats: o.seats,
    role: o.role,
    ownerUserId: o.ownerUserId ?? null,
  })),
});

/**
 * @param server datos del sitio
 * @param request transporte
 * @returns consulta de plan por usuario, enlace y cambios
 */
export function sitePlanApi(server: Server, request: Request) {
  const cache = new Map<string, { at: number; value: Answer }>();
  const authorization = () => {
    const credentials = btoa(`${server.clientId}:${server.clientSecret}`);
    return { authorization: `Basic ${credentials}` };
  };

  async function get<T>(path: string, query: Record<string, string>): Promise<T | null> {
    const url = new URL(path, server.issuer);
    url.search = new URLSearchParams(query).toString();
    const response = await request(url.toString(), { headers: authorization() }).catch(() => null);
    if (!response?.ok) return null;
    const body: unknown = await response.json();
    return body as T;
  }

  async function answer(user: string): Promise<Answer | null> {
    const hit = cache.get(user);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = await get<Answer>('/api/billing/entitlements', { user });
    // Arx caído: vale lo último visto
    if (!value) return hit?.value ?? null;
    cache.set(user, { at: Date.now(), value });
    return value;
  }

  /**
   * @param userId ID del usuario en tu sitio
   * @returns su plan en Arx, o null si Arx no responde y no hay nada previo
   */
  const plan = async (userId: UserId): Promise<PlanInfo | null> => {
    const body = await answer(String(userId));
    return body ? infoOf(body) : null;
  };

  return {
    plan,

    /**
     * Envuelve la función con la que tu sitio ya calcula el plan.
     * @param local plan que tu sitio cobra por su cuenta
     * @returns el de mayor rango entre el tuyo y el personal de Arx
     */
    wrapPlan:
      <U extends UserId>(local: (userId: U) => string | null | Promise<string | null>) =>
      async (userId: U): Promise<string | null> => {
        const [mine, shared] = await Promise.all([local(userId), answer(String(userId))]);
        return effectivePlan(shared, mine);
      },

    /**
     * Anota en Arx qué usuario tuyo es esta persona.
     * @param subject `sub` de Arx
     * @param userId ID en tu sitio
     * @returns false si Arx no lo aceptó
     */
    link: async (subject: string, userId: UserId): Promise<boolean> => {
      cache.delete(String(userId));
      const response = await request(new URL('/api/billing/links', server.issuer).toString(), {
        method: 'POST',
        headers: { ...authorization(), 'content-type': 'application/json' },
        body: JSON.stringify({ sub: subject, userId: String(userId) }),
      }).catch(() => null);
      return response?.ok ?? false;
    },

    /**
     * Para tareas programadas: sin exponer ningún endpoint.
     * @param after `next` de la llamada anterior (0 la primera vez)
     * @returns eventos posteriores, o null si Arx no responde
     */
    changes: (after = 0): Promise<Changes | null> =>
      get<Changes>('/api/events', { after: String(after) }),
  };
}
