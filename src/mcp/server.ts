/** Servidor MCP mínimo (JSON-RPC): sin dependencias, para que se pueda auditar entero. */
import { GUIDE } from './guide.js';
import { TOOLS, type Tool } from './tools.js';

export interface McpEffects {
  /** Ejecuta una operación en Arx. */
  call(action: object): Promise<unknown>;
  /** Guarda credenciales fuera de la conversación; devuelve la ruta escrita. */
  save(file: string, values: Record<string, string>): Promise<string>;
}

export interface RpcMessage {
  id?: string | number | null;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string };
}

const SITE_KEYS = ['name', 'redirectUri', 'postLogoutUri', 'backchannelLogoutUri'] as const;

const pick = (input: Record<string, unknown>) =>
  Object.fromEntries(SITE_KEYS.map((key) => [key, input[key]]));

// El servidor de Arx valida cada campo y rechaza los de más
function toAction({ op }: Tool, input: Record<string, unknown>): object {
  if (op === 'addSite') return { op, site: pick(input) };
  if (op === 'editSite') return { op, clientId: input.clientId, site: pick(input) };
  return { op, ...input };
}

async function addSite(effects: McpEffects, tool: Tool, input: Record<string, unknown>) {
  const { envFile, ...site } = input;
  if (typeof envFile !== 'string') throw new Error('falta envFile');
  // Se comprueba el destino antes: un secreto emitido no se puede volver a pedir
  await effects.save(envFile, {});
  const made = (await effects.call(toAction(tool, site))) as Record<string, string>;
  const file = await effects.save(envFile, {
    ARX_CLIENT_ID: made.clientId ?? '',
    ARX_CLIENT_SECRET: made.clientSecret ?? '',
  });
  return { clientId: made.clientId, secretSavedTo: file };
}

async function runTool(effects: McpEffects, params: NonNullable<RpcMessage['params']>) {
  const tool = TOOLS.find((candidate) => candidate.name === params.name);
  if (!tool) throw new Error('herramienta desconocida');
  const input = params.arguments ?? {};
  if (tool.op === 'guide') return GUIDE;
  if (tool.op === 'addSite') return addSite(effects, tool, input);
  return effects.call(toAction(tool, input));
}

async function callTool(effects: McpEffects, params: NonNullable<RpcMessage['params']>) {
  try {
    const data = await runTool(effects, params);
    return {
      content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }],
      isError: false,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'fallo';
    return { content: [{ type: 'text', text: message }], isError: true };
  }
}

async function resultOf(effects: McpEffects, { method, params = {} }: RpcMessage) {
  if (method === 'initialize') {
    return {
      protocolVersion: params.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'arx', version: '0.4.1' },
      instructions: 'Antes de integrar Arx en una app, llama a integration_guide.',
    };
  }
  if (method === 'ping') return {};
  if (method === 'tools/list') {
    return { tools: TOOLS.map(({ op: _op, ...tool }) => tool) };
  }
  if (method === 'tools/call') return callTool(effects, params);
  return undefined;
}

/**
 * @param effects llamadas a Arx y guardado de credenciales
 * @returns manejador de un mensaje; undefined si no lleva respuesta
 */
export function createMcp(effects: McpEffects) {
  return async (message: RpcMessage): Promise<object | undefined> => {
    // Las notificaciones no tienen id ni respuesta
    if (message.id === undefined) return undefined;
    const base = { jsonrpc: '2.0', id: message.id };
    const result = await resultOf(effects, message);
    if (result === undefined) {
      return { ...base, error: { code: -32601, message: 'método no disponible' } };
    }
    return { ...base, result };
  };
}
