/** Pantalla para quien entra sin haber confirmado su correo en Arx. */

export interface Pending {
  /** Cuenta de Arx, donde se pide otro enlace. */
  accountUrl: string;
  /** Vuelve a intentar la entrada. */
  retryUrl: string;
}

const TEXT = {
  es: {
    title: 'Confirma tu correo',
    intro: 'Te enviamos un enlace al crear tu cuenta. Ábrelo y vuelve aquí.',
    account: 'No llegó o venció: pide otro en tu cuenta',
    retry: 'Ya confirmé, entrar',
  },
  en: {
    title: 'Confirm your email',
    intro: 'We sent you a link when you created your account. Open it and come back.',
    account: 'Missing or expired: request another from your account',
    retry: 'I confirmed it, sign in',
  },
};

/**
 * @param pending enlaces de la pantalla
 * @param languages cabecera `Accept-Language`
 * @returns página completa
 */
export function unverifiedPage({ accountUrl, retryUrl }: Pending, languages = ''): string {
  const lang = languages === '' || languages.startsWith('es') ? 'es' : 'en';
  const text = TEXT[lang];
  return `<!doctype html>
<html lang="${lang}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text.title}</title>
<style>
:root { color-scheme: light dark }
body { font: 1rem/1.5 system-ui, sans-serif; max-width: 24rem; margin: 4rem auto; padding: 0 1rem }
a { display: block; margin-top: 1rem }
</style>
<main>
<h1>${text.title}</h1>
<p>${text.intro}</p>
<a href="${accountUrl}" target="_blank" rel="noopener">${text.account}</a>
<a href="${retryUrl}">${text.retry}</a>
</main>
</html>`;
}
