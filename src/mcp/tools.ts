/** Herramientas que una IA puede usar; cada una es una operación de `/api/automation`. */

const text = (description: string) => ({ type: 'string', description });

const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const siteFields = {
  name: text('Nombre visible del sitio'),
  redirectUri: text('URL https del callback de login'),
  postLogoutUri: text('URL https a la que volver tras cerrar sesión'),
  backchannelLogoutUri: text('URL https que recibe el cierre global'),
};

const sitePlan = object(
  {
    key: text('Clave: minúsculas, números, _ o -'),
    name: text('Nombre del plan en el sitio'),
    rank: { type: 'integer', description: 'Mayor rango, más permisos (1 a 1000)' },
    audience: { type: 'string', enum: ['person', 'company'] },
  },
  ['key', 'name', 'rank'],
);

const plan = object(
  {
    key: text('Clave del plan de Arx'),
    name: text('Nombre del plan'),
    amountCents: { type: 'integer', description: 'Precio en centavos, mínimo 100' },
    currency: text('Código de tres letras, p. ej. MXN'),
    months: { type: 'integer', description: 'Meses que cubre (1 a 36)' },
    mapping: {
      type: 'object',
      description: 'clientId de cada sitio → clave del plan de ese sitio',
      additionalProperties: { type: 'string' },
    },
    memberCents: { type: 'integer' },
    minMembers: { type: 'integer' },
  },
  ['key', 'name', 'amountCents', 'currency', 'months', 'mapping'],
);

export interface Tool {
  name: string;
  op: string;
  description: string;
  inputSchema: ReturnType<typeof object>;
}

export const TOOLS: readonly Tool[] = [
  {
    name: 'integration_guide',
    op: 'guide',
    description: 'Cómo integrar Arx en el código de una app. Léela antes de empezar.',
    inputSchema: object({}),
  },
  {
    name: 'list_sites',
    op: 'sites',
    description: 'Dominios (con su registro TXT) y sitios conectados.',
    inputSchema: object({}),
  },
  {
    name: 'add_domain',
    op: 'addDomain',
    description:
      'Agrega un dominio y devuelve el TXT a publicar. No hace falta para subdominios de uno ya verificado.',
    inputSchema: object({ host: text('Dominio, p. ej. tienda.com') }),
  },
  {
    name: 'verify_domain',
    op: 'verifyDomain',
    description: 'Comprueba el registro TXT. El DNS puede tardar unos minutos.',
    inputSchema: object({ host: text('Dominio ya agregado') }),
  },
  {
    name: 'add_site',
    op: 'addSite',
    description:
      'Conecta un sitio de un dominio verificado. El secreto se guarda en `envFile` y no se muestra.',
    inputSchema: object({
      ...siteFields,
      envFile: text('Archivo de entorno o .dev.vars dentro del proyecto'),
    }),
  },
  {
    name: 'edit_site',
    op: 'editSite',
    description: 'Cambia el nombre o las URLs de un sitio.',
    inputSchema: object({ clientId: text('Sitio'), ...siteFields }),
  },
  {
    name: 'set_events_url',
    op: 'eventsUrl',
    description: 'URL donde el sitio recibe los eventos firmados; vacía deja de enviarlos.',
    inputSchema: object({ clientId: text('Sitio'), url: text('https://…/arx/events') }),
  },
  {
    name: 'set_site_plans',
    op: 'sitePlans',
    description: 'Declara los planes que entiende un sitio.',
    inputSchema: object({ clientId: text('Sitio'), plans: { type: 'array', items: sitePlan } }),
  },
  {
    name: 'list_plans',
    op: 'plans',
    description: 'Planes de Arx publicados y qué dan en cada sitio.',
    inputSchema: object({}),
  },
  {
    name: 'preview_plan',
    op: 'previewPlan',
    description: 'Muestra el efecto de un plan sin publicarlo.',
    inputSchema: object({ plan }),
  },
  {
    name: 'publish_plan',
    op: 'publishPlan',
    description: 'Publica un plan de Arx.',
    inputSchema: object({ plan }),
  },
  { name: 'summary', op: 'summary', description: 'Accesos y totales.', inputSchema: object({}) },
];
