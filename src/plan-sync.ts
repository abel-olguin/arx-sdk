/** Llama a `onPlan` solo cuando el plan cambia. */
import type { PlanInfo, UserId } from './site-plans.js';

// Tope de la memoria por proceso
const MAX_REMEMBERED = 10_000;

/**
 * @param plan consulta por usuario
 * @param onPlan función del sitio, si la puso
 * @returns revisión con un mínimo de espera entre consultas
 */
export function planSync(
  plan: (userId: UserId) => Promise<PlanInfo | null>,
  onPlan: ((userId: string, info: PlanInfo) => unknown) | undefined,
) {
  const seen = new Map<string, { next: number; signature: string }>();

  // Con `everyMs` 0 (al entrar) no se espera
  const waiting = (user: string, everyMs: number) =>
    everyMs > 0 && Date.now() < (seen.get(user)?.next ?? 0);

  return async (userId: UserId, everyMs: number): Promise<void> => {
    if (!onPlan) return;
    const user = String(userId);
    if (waiting(user, everyMs)) return;
    const info = await plan(user);
    if (!info?.linked) return;
    const signature = JSON.stringify(info);
    // Al entrar se llama aunque no haya cambiado
    if (everyMs === 0 || seen.get(user)?.signature !== signature) await onPlan(user, info);
    if (seen.size >= MAX_REMEMBERED) seen.clear();
    seen.set(user, { next: Date.now() + everyMs, signature });
  };
}
