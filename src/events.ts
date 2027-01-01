/** Eventos que Arx envía firmados a la URL de eventos del sitio. */

export type PlanEventName =
  | 'plan.activated'
  | 'plan.changed'
  | 'plan.renewed'
  | 'plan.canceled'
  | 'plan.resumed'
  | 'plan.ended';

interface Base {
  /** Creciente: descarta los que ya procesaste. */
  id: number;
  /** Cuándo ocurrió, en ms. */
  at: number;
  /** `sub` de Arx. */
  sub: string;
  /** Usuario de tu sitio, o null si nunca entró con Arx. */
  userId: string | null;
}

interface PlanData {
  scope: 'person' | 'company';
  plan: string;
  name: string;
  until: number;
  renews: boolean;
  /** En `plan.changed`, `renewed`, `canceled` y `resumed`. */
  previousPlan?: string;
  /** Solo `plan.ended`. */
  reason?: 'expired' | 'withdrawn';
  /** Solo planes de empresa. */
  seats?: number;
  role?: 'owner' | 'member';
  ownerSub?: string;
  ownerUserId?: string | null;
}

export type SiteEvent =
  | { [T in PlanEventName]: Base & PlanData & { type: T } }[PlanEventName]
  | (Base & { type: 'session.closed'; sid: string })
  | (Base & { type: 'account.deleted' });

export type EventHandlers = {
  [T in SiteEvent['type']]?: (event: Extract<SiteEvent, { type: T }>) => unknown;
} & {
  /** Se llama con todos, además del específico. */
  any?: (event: SiteEvent) => unknown;
};

/**
 * @param verify comprobación de firma, emisor y audiencia
 * @param handlers qué hacer con cada tipo
 * @returns manejador de `POST` para cualquier framework con `Request`
 */
export function eventReceiver(
  verify: (token: string) => Promise<SiteEvent>,
  handlers: EventHandlers,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const event = await verify(await request.text()).catch(() => null);
    if (!event) return new Response(null, { status: 401 });
    const handle = handlers[event.type] as ((e: SiteEvent) => unknown) | undefined;
    // Si algo falla se responde 500 y Arx reintenta
    try {
      await handle?.(event);
      await handlers.any?.(event);
    } catch {
      return new Response(null, { status: 500 });
    }
    return new Response(null, { status: 204 });
  };
}
