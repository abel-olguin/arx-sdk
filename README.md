# @neolis-group/arx-sdk

SDK de servidor para agregar **“Entrar con Arx”** a una aplicación: login OpenID Connect con PKCE, plan compartido y cierre de sesión en todos los sitios. Funciona en Node 20+, Bun, Deno y Cloudflare Workers.

Documentación completa y API HTTP: <https://arx.neolisgroup.com/developers>

```sh
npm install @neolis-group/arx-sdk
```

```ts
import { arx } from '@neolis-group/arx-sdk';

const client = arx({
  issuer: 'https://arx.neolisgroup.com/api/auth',
  clientId: process.env.ARX_CLIENT_ID!,
  clientSecret: process.env.ARX_CLIENT_SECRET!,
  redirectUri: 'https://tienda.example.com/auth/arx/callback',
});

// Inicio: guardar `transaction` ligada al navegador y redirigir a `url`
const { url, transaction } = await client.startLogin();

// Callback: identidad verificada (firma, emisor, audiencia, state y nonce)
const who = await client.finishLogin(new URL(request.url), transaction);
```

## Botón para Hono

No toca tu login ni tu sesión. Guarda aparte, cifrada, la identidad de Arx amarrada al ID de tu usuario.

```ts
import { arxButton } from '@neolis-group/arx-sdk/hono';

const arx = arxButton({ issuer, clientId, clientSecret, sealKey }); // sealKey: 32+ caracteres

app.route(
  '/auth/arx',
  arx.routes(redirectUri, async (c, who) => {
    const user = await buscarOCrear(who.email); // como con Google
    await abrirTuSesion(c, user.id);
    await arx.bind(c, user.id);
    return c.redirect('/app');
  }),
);

app.use(
  '/app/*',
  arx.guard({
    userId: (c) => usuarioActual(c)?.id, // solo lee tu sesión
    everyMs: 60_000, // cada cuánto preguntar a Arx
    onlyArx: true, // contraseña y Google pasan igual que siempre
    onDenied: (c, reason) => {
      cerrarTuSesion(c);
      return c.redirect('/auth/arx/start');
    },
  }),
);

app.use('/logout', arx.signOut());
```

- `guard` es **solo para rutas privadas**. Sin `bind` nadie pasa.
- Si tu sitio tiene otros logins (contraseña, Google), usa `onlyArx: true`: vigila solo a quien entró con Arx. `onDenied` debe cerrar tu sesión. Quien borre a mano la cookie de Arx sigue dentro hasta que venza tu sesión.
- El correo debe estar confirmado en Arx. Si no, el callback muestra cómo confirmarlo y deja reintentar; para usar tu propia pantalla pasa `onUnverified(c, { accountUrl, retryUrl })`.
- API con Bearer: entrega `await arx.token(who, user.id)` y que el front lo mande en `x-arx-token`. Con `id_token`, usa `await arx.identify(idToken)`.
- Razones: `plan_expired`, `logged_out`, `session_expired`, `blocked`, `account_deleted`, `wrong_user`, `invalid_token`, `arx_unavailable`.
- Si Arx no responde se tolera `graceMs` (1 hora); después niega sin cerrar sesiones.

### Sin middleware o sin Hono

`arxGate(config)` (exportado por `@neolis-group/arx-sdk`) da `token`, `check`, `logout` e `identify`. **Tú** llamas a `check` en todo lo que requiera plan, cierras tu sesión cuando falle y llamas a `logout` al salir. Guarda el token dentro de tu sesión, no en una cookie aparte.

## Plan en tu aplicación (0.6.0)

```ts
const info = await arx.plan(user.id); // { plan: 'personal', until, renews, companies }
const planOf = arx.wrapPlan(localPlan); // gana el de mayor rango
app.use('/app/*', arx.withPlan({ userId })); // c.get('arxPlan')
const changes = await arx.changes(cursor); // sin exponer endpoints
```

Con `onPlan` en `arxButton`, el SDK te entrega el plan para guardarlo en tus tablas. Marca su origen para no pisar a quien te paga directo.

## Eventos

```ts
app.post(
  '/arx/events',
  arx.events({
    'plan.ended': (e) => clearArxPlan(e.userId),
    any: (e) => log(e.id, e.type),
  }),
);
```

La URL se pone en `/panel` o con `set_events_url`. Tipos: `plan.activated`, `plan.changed`, `plan.renewed`, `plan.canceled`, `plan.resumed`, `plan.ended`, `session.closed`, `account.deleted`.

## Funciones

| Función                                  | Para qué                                                  |
| ---------------------------------------- | --------------------------------------------------------- |
| `startLogin`, `finishLogin`              | Login con PKCE                                            |
| `entitlements`, `hasPlan`, `requirePlan` | Plan vigente y middleware                                 |
| `verifyLogout`, `logoutUrl`              | Cierre global                                             |
| `arxSite(client, { store })`             | Ligar cuentas, plan efectivo y back-channel sobre tu base |

El `clientSecret` va solo en el servidor. Nunca ligues cuentas solo porque el correo coincide.

## Configurar con una IA (MCP)

En `/panel` → **Llaves**, crea una llave con permiso _Configurar_ limitada a tus dominios. Luego agrega el servidor MCP a tu herramienta, con la llave en la variable de entorno `ARX_API_KEY`:

```json
{
  "mcpServers": {
    "arx": {
      "command": "npx",
      "args": ["-y", "-p", "@neolis-group/arx-sdk", "arx-mcp"],
      "env": { "ARX_URL": "https://arx.neolisgroup.com", "ARX_API_KEY": "${ARX_API_KEY}" }
    }
  }
}
```

La herramienta `integration_guide` le explica a la IA cómo integrar el SDK en tu app. La IA puede agregar y verificar dominios, conectar sitios y publicar planes. No puede tocar usuarios, cobros ni borrar. El secreto de cada sitio se escribe en tu archivo de entorno, no en la conversación.

**Riesgo:** quien tenga una llave de configuración puede registrar un sitio en tus dominios y recibir la identidad de quien entre en él. Usa vigencias cortas y revócala al terminar.

## Licencia

MIT
