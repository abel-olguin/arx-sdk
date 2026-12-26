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
