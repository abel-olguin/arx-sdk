import { createLocalJWKSet, type JSONWebKeySet, type JWTPayload, jwtVerify } from 'jose';
import { type EventHandlers, eventReceiver, type SiteEvent } from './events.js';
import { allows, type Barrier, type Entitlement, type Subscriber } from './plans.js';
import { sitePlanApi } from './site-plans.js';
import { sessionApi } from './status.js';

export type { EventHandlers, PlanEventName, SiteEvent } from './events.js';
export * from './gate.js';
export * from './plans.js';
export * from './site.js';
export type { Changes, CompanyPlan, PlanInfo, UserId } from './site-plans.js';
export type { Reason, Verdict } from './status.js';

// Vida del permiso en caché: una cancelación o devolución tarda como mucho esto
const CACHE_MS = 60_000;
// Tras rotar aparece una llave desconocida: se recarga pronto
const UNKNOWN_KEY_MS = 5000;
const DELETED_EVENT = 'urn:arx:event:account-deleted';

// Identificador de evento definido por OpenID, no es una URL que se visite
// eslint-disable-next-line sonarjs/no-clear-text-protocols
const BACKCHANNEL_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

export interface ArxConfig {
  /** `https://{tenant}.{dominio}/api/auth` */
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Sustituible (service binding, pruebas). */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

/** Datos que el sitio guarda (ligados a su navegador) entre el inicio y el callback. */
export interface LoginTransaction {
  state: string;
  nonce: string;
  verifier: string;
}

export interface Identity {
  issuer: string;
  subject: string;
  sessionId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  idToken: string;
}

export interface LogoutNotice {
  subject: string | undefined;
  sessionId: string | undefined;
  /** Identificador único: el sitio rechaza repetidos. */
  tokenId: string;
  /** La cuenta se borró en Arx: el sitio decide qué hacer con sus datos. */
  accountDeleted: boolean;
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * Cliente OIDC (Authorization Code + PKCE) para el backend de un sitio.
 * @param config datos del sitio registrado
 * @returns operaciones de login y logout
 */
export function arx(config: ArxConfig) {
  const request =
    config.fetch ?? // Una redirección no debe llevarse el secreto del sitio
    ((url: string, init?: RequestInit) => fetch(url, { redirect: 'manual', ...init }));
  let keys: { at: number; set: ReturnType<typeof createLocalJWKSet> } | undefined;

  const loadKeys = async () => {
    const response = await request(`${config.issuer}/jwks`);
    const body: unknown = await response.json();
    keys = { at: Date.now(), set: createLocalJWKSet(body as JSONWebKeySet) };
    return keys;
  };

  const check = async (token: string, set: ReturnType<typeof createLocalJWKSet>) => {
    const { payload } = await jwtVerify(token, set, {
      issuer: config.issuer,
      audience: config.clientId,
      algorithms: ['ES256'],
      requiredClaims: ['exp', 'iat'],
    });
    return payload;
  };

  const verify = async (token: string): Promise<JWTPayload> => {
    const current = keys ?? (await loadKeys());
    try {
      return await check(token, current.set);
    } catch (error) {
      // La llave pudo rotar; el margen evita que tokens basura provoquen descargas
      const unknown = (error as { code?: string }).code === 'ERR_JWKS_NO_MATCHING_KEY';
      if (Date.now() - current.at < (unknown ? UNKNOWN_KEY_MS : CACHE_MS)) throw error;
      return check(token, (await loadKeys()).set);
    }
  };

  const identity = (claims: JWTPayload, idToken: string): Identity => ({
    issuer: config.issuer,
    subject: text(claims.sub),
    sessionId: text(claims.sid),
    email: text(claims.email),
    emailVerified: claims.email_verified === true,
    name: text(claims.name),
    idToken,
  });

  const cache = new Map<string, { at: number; value: Entitlement }>();

  const entitlements = async (subject: string): Promise<Entitlement | null> => {
    const hit = cache.get(subject);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const url = new URL('/api/billing/entitlements', config.issuer);
    url.searchParams.set('sub', subject);
    const basic = btoa(`${config.clientId}:${config.clientSecret}`);
    const response = await request(url.toString(), {
      headers: { authorization: `Basic ${basic}` },
    }).catch(() => null);
    if (!response?.ok) return null;
    const body: unknown = await response.json();
    const value = body as Entitlement;
    cache.set(subject, { at: Date.now(), value });
    return value;
  };

  const hasPlan = async ({ subject, localPlan }: Subscriber, required: string) =>
    allows(subject ? await entitlements(subject) : null, localPlan, required);

  const verifyEvent = async (token: string): Promise<SiteEvent> => {
    const { event } = await verify(token);
    if (!event) throw new Error('no es un evento de Arx');
    return event as SiteEvent;
  };

  return {
    ...sitePlanApi(config, request),
    verifyEvent,

    /**
     * @param handlers qué hacer con cada tipo de evento
     * @returns manejador de `POST` para tu URL de eventos
     */
    events: (handlers: EventHandlers) => eventReceiver(verifyEvent, handlers),

    issuer: config.issuer,
    entitlements,
    hasPlan,
    ...sessionApi(config, request),

    /**
     * Para APIs que reciben el `id_token` desde su front; no comprueba `nonce`.
     * @param idToken token de Arx
     * @returns identidad con correo verificado
     * @throws si no es un `id_token` válido de este sitio
     */
    async identify(idToken: string): Promise<Identity> {
      const claims = await verify(idToken);
      // Un aviso de cierre lleva la misma firma: no sirve como identidad
      if (claims.events !== undefined || claims.email_verified !== true) {
        throw new Error('id_token no válido');
      }
      return identity(claims, idToken);
    },

    /**
     * Middleware (Hono y compatibles).
     * @param required plan mínimo de este sitio
     * @param barrier quién es el usuario y qué responder si no alcanza
     * @returns middleware que deja pasar solo con plan suficiente
     */
    requirePlan<C>(required: string, barrier: Barrier<C>) {
      return async (context: C, next: () => Promise<void>): Promise<Response | undefined> => {
        if (!(await hasPlan(await barrier.who(context), required))) return barrier.deny(context);
        await next();
        return undefined;
      };
    },

    /**
     * @param seed valores propios del sitio, si ya genera su `state` o verificador
     * @returns URL a la que redirigir y datos a conservar hasta el callback
     */
    async startLogin(
      seed: Partial<LoginTransaction> = {},
    ): Promise<{ url: string; transaction: LoginTransaction }> {
      const transaction = { state: random(), nonce: random(), verifier: random(), ...seed };
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(transaction.verifier),
      );
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        scope: 'openid profile email',
        state: transaction.state,
        nonce: transaction.nonce,
        code_challenge: base64url(new Uint8Array(digest)),
        code_challenge_method: 'S256',
      });
      return { url: `${config.issuer}/oauth2/authorize?${query.toString()}`, transaction };
    },

    /**
     * @param callback URL completa recibida en `redirectUri`
     * @param transaction datos guardados por `startLogin`
     * @returns identidad verificada
     * @throws si `state`, `nonce`, firma, emisor o audiencia no coinciden
     */
    async finishLogin(callback: URL, transaction: LoginTransaction): Promise<Identity> {
      const code = callback.searchParams.get('code');
      if (!code || callback.searchParams.get('state') !== transaction.state) {
        throw new Error('respuesta de login no válida');
      }
      const basic = btoa(`${config.clientId}:${config.clientSecret}`);
      const response = await request(`${config.issuer}/oauth2/token`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${basic}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: config.redirectUri,
          code_verifier: transaction.verifier,
        }).toString(),
      });
      if (!response.ok) throw new Error('canje de código rechazado');
      const body: unknown = await response.json();
      const { id_token: idToken } = body as { id_token: string };
      const claims = await verify(idToken);
      if (claims.nonce !== transaction.nonce) throw new Error('nonce no coincide');
      return identity(claims, idToken);
    },

    /**
     * @param logoutToken valor de `logout_token` recibido por back-channel
     * @returns sesiones a cerrar
     * @throws si no es un token de logout válido
     */
    async verifyLogout(logoutToken: string): Promise<LogoutNotice> {
      const claims = await verify(logoutToken);
      const events = claims.events as Record<string, unknown> | undefined;
      if (!events?.[BACKCHANNEL_EVENT] || claims.nonce !== undefined || !claims.jti) {
        throw new Error('token de logout no válido');
      }
      const subject = claims.sub;
      const sessionId = typeof claims.sid === 'string' ? claims.sid : undefined;
      if (!subject && !sessionId) throw new Error('token de logout sin sujeto');
      const accountDeleted = DELETED_EVENT in events;
      return { subject, sessionId, tokenId: claims.jti, accountDeleted };
    },

    /**
     * @param idToken token de la sesión que se cierra
     * @param returnTo URL registrada a la que volver
     * @returns URL de cierre global
     */
    logoutUrl(idToken: string, returnTo: string): string {
      const query = new URLSearchParams({
        id_token_hint: idToken,
        post_logout_redirect_uri: returnTo,
        client_id: config.clientId,
      });
      return `${config.issuer}/oauth2/end-session?${query.toString()}`;
    },

    /**
     * La cuenta es común a todos los sitios: la persona la borra en Arx y confirma por correo.
     * Los sitios reciben después el aviso por back-channel con `accountDeleted`.
     * @returns página de Arx donde la persona borra su cuenta
     */
    deleteAccountUrl(): string {
      return new URL('/account?borrar#perfil', config.issuer).toString();
    },
  };
}
