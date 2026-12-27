/** "Entrar con Arx" como botón de proveedor para Hono. */

import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { arxGate, type GateConfig, type Timing, type UserId, type Who } from './gate.js';
import { arx, type Identity, type LoginTransaction } from './index.js';
import { open, seal } from './seal.js';
import type { Reason } from './status.js';
import { type Pending, unverifiedPage } from './unverified.js';

export type { GateConfig, Timing, UserId, Who } from './gate.js';
export type { Identity } from './index.js';
export type { Reason } from './status.js';
export type { Pending } from './unverified.js';

export interface ButtonConfig extends GateConfig {
  /** false solo para probar sobre http en un navegador que no lo trate como seguro. */
  secureCookies?: boolean;
  /** Sustituye la pantalla de correo sin confirmar. */
  onUnverified?: (c: Context, pending: Pending) => Response | Promise<Response>;
}

export interface GuardOptions extends Partial<Timing> {
  /** Usuario de la sesión del sitio en esta petición; solo se lee. */
  userId: (c: Context) => UserId | undefined | Promise<UserId | undefined>;
  /** El sitio decide: cerrar su sesión, mandar a pagar o al login. */
  onDenied?: (c: Context, reason: Reason) => Response | Promise<Response>;
}

/** Cabecera donde una API con Bearer recibe el token de Arx. */
export const ARX_HEADER = 'x-arx-token';

const YEAR_S = 31_536_000;
const SHORT_S = 600;

const unavailable = (c: Context, reason: Reason) =>
  c.json({ reason }, reason === 'arx_unavailable' ? 503 : 401);

/**
 * No toca la sesión del sitio: guarda la suya aparte.
 * @param config datos del sitio
 * @returns login, guardia de rutas privadas, salida y camino manual
 */
export function arxButton(config: ButtonConfig) {
  const gate = arxGate(config);
  const names = {
    tx: `arx_tx_${config.clientId}`,
    pending: `arx_pending_${config.clientId}`,
    session: `arx_session_${config.clientId}`,
  };
  const secure = config.secureCookies ?? true;
  const cookie = { httpOnly: true, secure, sameSite: 'Lax', path: '/' } as const;
  // Identidad del callback en curso, para `bind` dentro de la misma petición
  const arriving = new WeakMap<Request, Who>();

  const keep = (c: Context, value: string) => {
    setCookie(c, names.session, value, { ...cookie, maxAge: YEAR_S });
  };
  const carried = (c: Context) => c.req.header(ARX_HEADER) ?? getCookie(c, names.session) ?? '';
  const sealed = (value: object) => seal(config.sealKey, value);

  // Sin correo confirmado no se entra: se explica cómo confirmarlo
  const unverified = (c: Context) => {
    const pending = {
      accountUrl: new URL('/account', config.issuer).toString(),
      retryUrl: new URL('start', c.req.url).pathname,
    };
    if (config.onUnverified) return config.onUnverified(c, pending);
    return c.html(unverifiedPage(pending, c.req.header('accept-language')), 403);
  };

  async function callback(
    c: Context,
    client: ReturnType<typeof arx>,
    onIdentity: (c: Context, who: Identity) => Response | Promise<Response>,
  ) {
    const saved = getCookie(c, names.tx);
    deleteCookie(c, names.tx, cookie);
    const transaction = saved ? await open<LoginTransaction>(config.sealKey, saved) : null;
    if (!transaction) return c.redirect('/?error=arx');
    const who = await client.finishLogin(new URL(c.req.url), transaction).catch(() => null);
    if (!who) return c.redirect('/?error=arx');
    if (!who.emailVerified) return unverified(c);
    const { subject, sessionId } = who;
    arriving.set(c.req.raw, { subject, sessionId });
    // Alta en dos pasos: la identidad espera a que exista el usuario
    const waiting = await sealed({ subject, sessionId });
    setCookie(c, names.pending, waiting, { ...cookie, maxAge: SHORT_S });
    return onIdentity(c, who);
  }

  /**
   * @param redirectUri URL registrada del callback
   * @param onIdentity busca o crea al usuario y abre la sesión del sitio
   * @returns rutas `/start` y `/callback`
   */
  function routes(
    redirectUri: string,
    onIdentity: (c: Context, who: Identity) => Response | Promise<Response>,
  ) {
    const client = arx({ ...config, redirectUri });
    const app = new Hono();
    app.get('/start', async (c) => {
      const { url, transaction } = await client.startLogin();
      setCookie(c, names.tx, await sealed(transaction), { ...cookie, maxAge: SHORT_S });
      return c.redirect(url);
    });
    app.get('/callback', (c) => callback(c, client, onIdentity));
    return app;
  }

  /**
   * Amarra Arx al usuario del sitio que acaba de entrar.
   * @param c contexto
   * @param user ID del usuario en el sitio
   */
  async function bind(c: Context, user: UserId): Promise<void> {
    const waiting = getCookie(c, names.pending);
    const stored = waiting ? await open<Who>(config.sealKey, waiting) : null;
    const who = arriving.get(c.req.raw) ?? stored;
    if (!who) return;
    keep(c, await gate.token(who, user));
    deleteCookie(c, names.pending, cookie);
  }

  /**
   * Solo para rutas privadas.
   * @param options usuario actual, ritmo y respuesta al negar
   * @returns middleware
   */
  function guard(options: GuardOptions): MiddlewareHandler {
    const deny = options.onDenied ?? unavailable;
    return async (c, next) => {
      const user = await options.userId(c);
      const token = carried(c);
      if (!token || user === undefined) return deny(c, 'invalid_token');
      const result = await gate.renew(token, user, options);
      if (!result.valid) return deny(c, result.reason);
      // Se anota en la cookie: vale también sin memoria entre peticiones
      if (result.token && getCookie(c, names.session)) keep(c, result.token);
      await next();
      return undefined;
    };
  }

  /** @returns middleware para la ruta de salida del sitio */
  function signOut(): MiddlewareHandler {
    return async (c, next) => {
      const token = carried(c);
      await next();
      if (c.res.status >= 400) return;
      await gate.logout(token);
      deleteCookie(c, names.session, cookie);
    };
  }

  return {
    routes,
    bind,
    guard,
    signOut,
    check: gate.check,
    logout: gate.logout,
    identify: gate.identify,
    token: gate.token,
  };
}
