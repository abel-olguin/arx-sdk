/** Identidad de Arx amarrada a un usuario del sitio, sin tocar la sesión del sitio. */

import { type ArxConfig, arx, type Identity } from './index.js';
import { open, seal } from './seal.js';
import type { UserId } from './site-plans.js';
import type { Reason } from './status.js';

export interface GateConfig extends Omit<ArxConfig, 'redirectUri'> {
  /** Llave para sellar lo que guarda el navegador: 32 caracteres o más, solo en el servidor. */
  sealKey: string;
}

export interface Timing {
  /** Cada cuánto se pregunta a Arx; también el retraso máximo de un cierre. */
  everyMs: number;
  /** Cuánto se tolera que Arx no responda. */
  graceMs: number;
}

export type { UserId };

export type Who = Pick<Identity, 'subject' | 'sessionId'>;

/** `token`: presente si conviene volver a guardarlo. */
export type Renewal = { valid: true; token?: string } | { valid: false; reason: Reason };

interface Binding {
  sub: string;
  sid: string;
  /** ID del usuario en el sitio; no el correo, que cambia y se reutiliza. */
  user: string;
  /** Hasta cuándo no hace falta volver a preguntar. */
  fresh: number;
  /** Última respuesta válida de Arx. */
  seen: number;
}

const DEFAULTS: Timing = { everyMs: 60_000, graceMs: 3_600_000 };
const MIN_KEY = 32;
// Tope de la memoria por proceso
const MAX_REMEMBERED = 10_000;

/**
 * @param config datos del sitio
 * @returns amarre, validación y cierre
 * @throws si `sealKey` es corta
 */
export function arxGate(config: GateConfig) {
  if (config.sealKey.length < MIN_KEY) throw new Error('sealKey: 32 caracteres o más');
  const client = arx({ ...config, redirectUri: '' });
  // Sin cookie que reescribir (Bearer, manual) el ritmo se recuerda por proceso
  const memory = new Map<string, Pick<Binding, 'fresh' | 'seen'>>();

  async function read(sealed: string): Promise<Binding | null> {
    const binding = await open<Binding>(config.sealKey, sealed);
    if (!binding?.user) return null;
    const known = memory.get(binding.sid);
    return known && known.seen > binding.seen ? { ...binding, ...known } : binding;
  }

  function remember(sid: string, value: Pick<Binding, 'fresh' | 'seen'>) {
    if (memory.size >= MAX_REMEMBERED) memory.clear();
    memory.set(sid, value);
  }

  async function ask(binding: Binding, timing: Timing): Promise<Renewal> {
    const now = Date.now();
    const verdict = await client.sessionStatus(binding.sub, binding.sid);
    if (verdict.valid) {
      const fresh = Math.min(now + timing.everyMs, verdict.until ?? Number.MAX_SAFE_INTEGER);
      remember(binding.sid, { fresh, seen: now });
      return { valid: true, token: await seal(config.sealKey, { ...binding, fresh, seen: now }) };
    }
    if (verdict.reason !== 'arx_unavailable') {
      memory.delete(binding.sid);
      return verdict;
    }
    // Arx no responde: vale lo último visto, dentro del margen
    return now - binding.seen < timing.graceMs ? { valid: true } : verdict;
  }

  /**
   * @param sealed token guardado
   * @param user usuario de la sesión del sitio
   * @param options ritmo de consulta
   * @returns vigencia y, si cambió, el token por guardar
   */
  async function renew(
    sealed: string,
    user: UserId,
    options: Partial<Timing> = {},
  ): Promise<Renewal> {
    const binding = await read(sealed);
    if (!binding) return { valid: false, reason: 'invalid_token' };
    if (binding.user !== String(user)) return { valid: false, reason: 'wrong_user' };
    if (Date.now() < binding.fresh) return { valid: true };
    return ask(binding, { ...DEFAULTS, ...options });
  }

  return {
    renew,

    plan: client.plan,
    wrapPlan: client.wrapPlan,
    link: client.link,
    changes: client.changes,
    events: client.events,

    /**
     * @param who identidad de Arx verificada
     * @param user usuario del sitio al que queda amarrada
     * @returns token sellado
     */
    token: async (who: Who, user: UserId): Promise<string> => {
      // Arx recuerda qué usuario es: así se puede preguntar por su ID
      await client.link(who.subject, user);
      const binding: Binding = {
        sub: who.subject,
        sid: who.sessionId,
        user: String(user),
        fresh: 0,
        seen: Date.now(),
      };
      return seal(config.sealKey, binding);
    },

    /**
     * Camino manual: el sitio decide cuándo preguntar y cierra su propia sesión.
     * @param sealed token guardado
     * @param user usuario de la sesión del sitio
     * @param options ritmo de consulta
     * @returns vigencia, o la razón
     */
    check: async (sealed: string, user: UserId, options: Partial<Timing> = {}) => {
      const result = await renew(sealed, user, options);
      return result.valid ? { valid: true as const } : result;
    },

    /**
     * Solo cuando la persona sale por voluntad propia.
     * @param sealed token guardado
     */
    logout: async (sealed: string): Promise<void> => {
      const binding = sealed ? await read(sealed) : null;
      if (!binding) return;
      memory.delete(binding.sid);
      await client.revokeSession(binding.sid);
    },

    /**
     * Para APIs que reciben el `id_token` desde su front.
     * @param idToken token de Arx
     * @returns identidad con correo verificado
     * @throws si el token no es válido o el correo no está verificado
     */
    identify: (idToken: string): Promise<Identity> => client.identify(idToken),
  };
}
