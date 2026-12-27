/** Sellado autenticado (AES-GCM) de lo que queda en manos del navegador. */

const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

const decode = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

async function keyFrom(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/**
 * @param secret llave del sitio
 * @param value contenido
 * @returns sobre cifrado
 */
export async function seal(secret: string, value: object): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const key = await keyFrom(secret);
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  return encode(new Uint8Array([...iv, ...box]));
}

/**
 * @param secret llave del sitio
 * @param sealed sobre recibido
 * @returns contenido, o null si fue alterado o es de otro sitio
 */
export async function open<T>(secret: string, sealed: string): Promise<T | null> {
  try {
    const raw = decode(sealed);
    const data = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw.slice(0, 12) },
      await keyFrom(secret),
      raw.slice(12),
    );
    return JSON.parse(new TextDecoder().decode(data)) as T;
  } catch {
    return null;
  }
}
