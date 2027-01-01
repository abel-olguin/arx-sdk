/** Guía que la IA lee antes de tocar el código de una app. */
export const GUIDE = `# Integrar "Entrar con Arx" en una app (servidor JS/TS)

La app conserva su login, usuarios y cobros. Arx se agrega al lado.

## 0. Antes de escribir código
Averigua y confirma con la persona: framework, dónde viven usuarios y sesiones, URL de producción,
si hay organizaciones y qué planes cobra ya. Sigue las convenciones del proyecto.

## 1. Registrar (herramientas de este servidor)
1. add_domain; la persona publica el registro TXT; verify_domain.
2. add_site con las URL https exactas del callback, de regreso tras salir y del back-channel.
   envFile: archivo de entorno de la app, que debe estar en .gitignore. No leas ni muestres el secreto.
3. Si hay planes: set_site_plans y publish_plan (antes preview_plan).

## 2. Configurar
Instala @neolis-group/arx-sdk. Variables: ARX_ISSUER, ARX_CLIENT_ID y ARX_CLIENT_SECRET
(add_site las escribe en envFile). En producción la persona carga el secreto en su hosting.
El secreto nunca llega al navegador.

## 3. Camino corto: botón (servidor Hono)
Si la app no necesita ligar cuentas existentes ni cobrar planes propios junto a Arx, usa esto y
omite las secciones 4 y 5. No lleva migraciones ni back-channel. Variable extra: ARX_SEAL_KEY
(32+ caracteres; la genera la persona).

import { arxButton } from '@neolis-group/arx-sdk/hono';
const arx = arxButton({ issuer, clientId, clientSecret, sealKey });
- app.route('/auth/arx', arx.routes(redirectUri, onIdentity)): en onIdentity busca o crea al
  usuario, abre la sesión de siempre y llama await arx.bind(c, user.id).
- app.use en rutas privadas: arx.guard({ userId, onDenied }). Nunca en rutas públicas.
  Con otros logins (contraseña, Google) agrega onlyArx: true.
  Recomendado, no obligatorio: guardar provider ('arx', 'google', 'password') en la sesión.
- Si el sitio da cosas distintas por plan: onPlan (guardar), wrapPlan, plan(userId) o withPlan.
- Eventos opcionales: app.post('/arx/events', arx.events({...})) y set_events_url con esa URL.
  Tipos: plan.activated|changed|renewed|canceled|resumed|ended, session.closed, account.deleted.
- app.use en la ruta de salida: arx.signOut().
Sin Hono: arxGate (token, check, logout); la app pregunta y cierra su sesión.

## 4. Persistencia
Migración: liga (usuario local único <-> cuenta de Arx única) y marca de sid en las sesiones.
Implementa SiteStore:
- userFor(account), accountOf(userId)
- link(userId, account): no pisa ligas existentes (restricciones únicas en ambos lados)
- unlink(userId)
- tagSession(session, sid), closeBySid(sid)
- closeByUser(userId, keep?): solo sesiones nacidas de Arx
- accountDeleted(userId): opcional

const client = arx({ issuer, clientId, clientSecret, redirectUri });
const site = arxSite(client, { store, isIndividual }); // isIndividual solo si hay organizaciones

### Rutas
- Inicio: const { url, transaction } = await site.start(). Guarda transaction en el servidor, ligada
  al navegador (cookie HttpOnly, Secure, SameSite=Lax), de un solo uso y con vencimiento. Redirige.
- Callback: const result = await site.signIn(new URL(peticion), transaction)
  - 'ok': crea la sesión de siempre para result.userId y llama result.track(sesion).
  - 'register': si result.identity.emailVerified, crea la cuenta y liga con site.link(userId, result.identity). Si ya existe
    una cuenta con ese correo, NO la ligues: pide que entre con su método actual y ligue desde ahí.
- Ligar (con sesión local): mismo inicio; en el callback, site.linkCallback(userId, url, transaction)
  devuelve 'linked' | 'other-account' | 'taken'.
- Desligar: site.unlink(userId, sesionActual).
- Back-channel: POST sin sesión ni CSRF; site.backchannel(campo logout_token del formulario).
  Responde 204; 400 si el token no es válido. Debe tolerar repetidos.
- Cerrar sesión en todos lados: redirige a client.logoutUrl(idToken, returnTo).
  Guarda identity.idToken en la sesión.
- Borrar cuenta: enlace a client.deleteAccountUrl(). La persona confirma por correo en Arx y llega
  el back-channel con accountDeleted. El sitio no puede editar el correo de la cuenta.
- plan.registered === false: la persona ya no tiene cuenta en Arx.

## 5. Planes junto a los propios
const plan = await site.planFor(user.id, user.plan);
Devuelve el mejor entre el plan local y el de Arx. No quites el cobro que ya existe.

## Reglas
- Nunca ligar solo porque el correo coincide.
- El segundo factor propio de la app se sigue pidiendo.
- Cambio mínimo: botón, rutas, migración y control de plan.

## 6. Verificar
Pruebas del store y de las rutas; después, login, ligar y cierre global en la app desplegada.
La llave de Arx no admite localhost.

Organizaciones y API para otros lenguajes: https://arx.neolisgroup.com/developers
`;
