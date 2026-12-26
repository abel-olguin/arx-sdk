#!/usr/bin/env node
/** `arx-mcp`: conecta una IA con un espacio de Arx por stdio. */
import { appendFile, readFile } from 'node:fs/promises';
import { basename, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createMcp, type McpEffects, type RpcMessage } from './server.js';

const url = process.env.ARX_URL ?? '';
const key = process.env.ARX_API_KEY ?? '';
// canParse y no URL.parse: Node 20 no lo tiene
const target = URL.canParse(url) ? new URL(url) : null;
const local = target?.hostname === 'localhost' || target?.hostname.endsWith('.localhost');
if (!key || !target || (target.protocol !== 'https:' && !local)) {
  process.stderr.write('Define ARX_URL (https) y ARX_API_KEY\n');
  process.exit(1);
}

const effects: McpEffects = {
  async call(action) {
    const response = await fetch(new URL('/api/automation', url), {
      method: 'POST',
      // Una redirección no debe llevarse la llave
      redirect: 'manual',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(action),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new Error((data as { error?: string } | null)?.error ?? 'rechazado');
    return data;
  },

  async save(file, values) {
    const path = resolve(file);
    const inside = !relative(process.cwd(), path).startsWith('..');
    if (!inside || !/^\.(env|dev\.vars)/.test(basename(path))) {
      throw new Error('envFile debe ser un archivo de entorno o .dev.vars dentro del proyecto');
    }
    // Ruta ya limitada arriba: dentro del proyecto y con nombre de archivo de entorno
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const current = await readFile(path, 'utf8').catch(() => '');
    if (/^ARX_CLIENT_SECRET=/m.test(current)) throw new Error('ese archivo ya tiene un secreto');
    // El emisor no es secreto: con él quedan las tres variables que pide el SDK
    const issuer = new URL('/api/auth', url).href;
    const all = Object.keys(values).length ? { ARX_ISSUER: issuer, ...values } : values;
    const lines = Object.entries(all).map(([name, value]) => `${name}=${value}\n`);
    const gap = current && !current.endsWith('\n') ? '\n' : '';
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    if (lines.length) await appendFile(path, gap + lines.join(''), { mode: 0o600 });
    return path;
  },
};

const handle = createMcp(effects);

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  let message: RpcMessage;
  try {
    message = JSON.parse(line) as RpcMessage;
  } catch {
    continue;
  }
  const reply = await handle(message);
  if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
}
