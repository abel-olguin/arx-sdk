/** Permiso vigente de un usuario en este sitio. */
export interface Entitlement {
  /** false: la persona ya no tiene cuenta en Arx. */
  registered?: boolean;
  /** Solo cuando se consulta con `sid`. */
  session?: 'ok' | 'logged_out' | 'session_expired' | 'blocked';
  plan: string | null;
  sitePlan: string | null;
  until: number | null;
  name?: string | null;
  /** false: cancelado, con acceso hasta `until`. */
  renews?: boolean;
  /** Planes de empresa que la cubren; cada uno va a la organización de `owner`, no a su cuenta. */
  organizations?: {
    sitePlan: string;
    seats: number;
    until: number;
    owner: string;
    role: 'owner' | 'member';
    name?: string;
    renews?: boolean;
    ownerUserId?: string | null;
  }[];
  /** `sub` de los compradores en cuyo equipo está, haya o no pago vigente. */
  teams?: string[];
  /** Rango de cada plan registrado del sitio. */
  ranks: Record<string, number>;
}

const rankOf = (entitlement: Entitlement, plan: string | null) =>
  plan === null ? -1 : (entitlement.ranks[plan] ?? -1);

/**
 * El de mayor rango entre el plan local y el de la plataforma.
 * @param entitlement respuesta de Arx, o null si no se pudo consultar
 * @param localPlan plan que el sitio ya cobra
 * @returns clave del plan efectivo, o null
 */
export function effectivePlan(
  entitlement: Entitlement | null,
  localPlan: string | null,
): string | null {
  if (!entitlement) return localPlan;
  const shared = entitlement.sitePlan;
  return rankOf(entitlement, shared) > rankOf(entitlement, localPlan) ? shared : localPlan;
}

/**
 * Ante la duda niega el acceso.
 * @param entitlement respuesta de Arx, o null
 * @param localPlan plan local
 * @param required plan mínimo
 * @returns true si el plan efectivo alcanza el requerido
 */
export function allows(
  entitlement: Entitlement | null,
  localPlan: string | null,
  required: string,
): boolean {
  const plan = effectivePlan(entitlement, localPlan);
  if (plan === required) return true;
  if (!entitlement || !(required in entitlement.ranks)) return false;
  return rankOf(entitlement, plan) >= rankOf(entitlement, required);
}

export interface Subscriber {
  subject: string | null;
  localPlan: string | null;
}

export interface Barrier<C> {
  who: (context: C) => Promise<Subscriber>;
  deny: (context: C) => Response | Promise<Response>;
}
