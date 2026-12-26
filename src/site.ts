import type { Identity, LoginTransaction, LogoutNotice } from './index.js';
import { type Entitlement, effectivePlan } from './plans.js';

/** Persistencia que aporta el sitio; `account` identifica una cuenta de Arx. */
export interface SiteStore<UserId, Session> {
  userFor(account: string): Promise<UserId | null>;
  accountOf(userId: UserId): Promise<string | null>;
  /** No debe pisar una liga existente del usuario ni de la cuenta. */
  link(userId: UserId, account: string): Promise<void>;
  unlink(userId: UserId): Promise<void>;
  /** Marca una sesión local como nacida de Arx. */
  tagSession(session: Session, sid: string): Promise<void>;
  /** Cierra las sesiones locales marcadas con ese `sid`. */
  closeBySid(sid: string): Promise<void>;
  /** Cierra solo las sesiones nacidas de Arx del usuario. */
  closeByUser(userId: UserId, keep?: Session): Promise<void>;
  /** Opcional: la persona borró su cuenta de Arx. Ya con sus sesiones cerradas. */
  accountDeleted?(userId: UserId): Promise<void>;
}

export interface SiteOptions<UserId, Session> {
  store: SiteStore<UserId, Session>;
  /**
   * false si la cuenta es de una organización: el plan personal no se le aplica.
   * Sitios sin organizaciones lo omiten.
   */
  isIndividual?: (userId: UserId) => Promise<boolean>;
}

export interface SiteClient {
  issuer: string;
  startLogin(
    seed?: Partial<LoginTransaction>,
  ): Promise<{ url: string; transaction: LoginTransaction }>;
  finishLogin(callback: URL, transaction: LoginTransaction): Promise<Identity>;
  verifyLogout(token: string): Promise<LogoutNotice>;
  entitlements(subject: string): Promise<Entitlement | null>;
}

export type AccountRef = Pick<Identity, 'issuer' | 'subject'>;

/** `register`: el sitio debe pedirle una cuenta propia (o ligar la suya). */
export type SignIn<UserId, Session> =
  | {
      status: 'ok';
      userId: UserId;
      identity: Identity;
      /** Llamar con la sesión local creada, para el cierre global. */
      track(session: Session): Promise<void>;
    }
  | { status: 'register'; identity: Identity };

export type LinkResult = 'linked' | 'other-account' | 'taken';

const accountKey = ({ issuer, subject }: AccountRef) => `${issuer}#${subject}`;

/**
 * Reglas comunes a cualquier sitio: nunca ligar por correo, cierre global solo
 * de sesiones de Arx y plan personal solo en cuentas individuales.
 * @param client cliente OIDC
 * @param options persistencia y tipo de cuenta del sitio
 * @returns operaciones del sitio
 */
export function arxSite<UserId, Session>(
  client: SiteClient,
  { store, isIndividual = () => Promise.resolve(true) }: SiteOptions<UserId, Session>,
) {
  /**
   * @param userId usuario con sesión local
   * @param ref identidad de Arx verificada
   * @returns resultado de la liga
   */
  async function link(userId: UserId, ref: AccountRef): Promise<LinkResult> {
    const account = accountKey(ref);
    const current = await store.accountOf(userId);
    if (current && current !== account) return 'other-account';
    await store.link(userId, account);
    return (await store.userFor(account)) === userId ? 'linked' : 'taken';
  }

  /**
   * @param userId usuario local
   * @returns permiso de la persona ligada; undefined si no aplica o Arx no respondió
   */
  async function entitlement(userId: UserId): Promise<Entitlement | undefined> {
    if (!(await isIndividual(userId))) return undefined;
    const account = await store.accountOf(userId);
    if (!account?.startsWith(`${client.issuer}#`)) return undefined;
    return (await client.entitlements(account.slice(client.issuer.length + 1))) ?? undefined;
  }

  return {
    /**
     * Para organizaciones: `organization` dice qué aplicar y `teams` a quién dar de baja.
     * @param subject `sub` de Arx
     * @returns permiso, o null si Arx no respondió (no actuar)
     */
    entitlementOf: (subject: string) => client.entitlements(subject),

    /**
     * @param seed valores propios del sitio
     * @returns URL de autorización y datos a conservar
     */
    start: (seed?: Partial<LoginTransaction>) => client.startLogin(seed),

    /**
     * @param callback URL recibida en `redirectUri`
     * @param transaction datos de `start`
     * @returns usuario local, o que debe registrarse
     * @throws si la respuesta de Arx no es válida
     */
    async signIn(callback: URL, transaction: LoginTransaction): Promise<SignIn<UserId, Session>> {
      const identity = await client.finishLogin(callback, transaction);
      const userId = await store.userFor(accountKey(identity));
      if (userId === null) return { status: 'register', identity };
      const track = (session: Session) => store.tagSession(session, identity.sessionId);
      return { status: 'ok', userId, identity, track };
    },

    /** Liga una identidad ya verificada; exigir antes sesión local del usuario. */
    link,

    /**
     * Verifica la respuesta de Arx y liga a quien ya inició sesión en el sitio.
     * @param userId usuario con sesión local
     * @param callback URL recibida en `redirectUri`
     * @param transaction datos de `start`
     * @returns resultado de la liga
     */
    async linkCallback(
      userId: UserId,
      callback: URL,
      transaction: LoginTransaction,
    ): Promise<LinkResult> {
      return link(userId, await client.finishLogin(callback, transaction));
    },

    /**
     * @param userId usuario local
     * @param keep sesión que permanece abierta
     */
    async unlink(userId: UserId, keep?: Session): Promise<void> {
      await store.closeByUser(userId, keep);
      await store.unlink(userId);
    },

    /**
     * Cierre global.
     * @param token `logout_token` recibido
     * @returns al cerrar las sesiones
     * @throws si no es un token de logout válido
     */
    async backchannel(token: string): Promise<void> {
      const { sessionId, subject, accountDeleted } = await client.verifyLogout(token);
      if (sessionId) return store.closeBySid(sessionId);
      const userId = await store.userFor(
        accountKey({ issuer: client.issuer, subject: subject ?? '' }),
      );
      if (userId === null) return;
      await store.closeByUser(userId);
      if (accountDeleted) await store.accountDeleted?.(userId);
    },

    entitlement,

    /**
     * @param userId usuario local
     * @param localPlan plan que el sitio ya cobra
     * @returns plan efectivo; las cuentas de empresa conservan el suyo
     */
    async planFor(userId: UserId, localPlan: string | null): Promise<string | null> {
      return effectivePlan((await entitlement(userId)) ?? null, localPlan);
    },
  };
}
