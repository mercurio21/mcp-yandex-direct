import { z } from 'zod';

export const clientLogin = z.string().min(1).optional()
  .describe('Только для агентства: логин клиента, с чьими кампаниями работать (список — direct_agency_clients). Рекламодателю не нужен.');
export const ids = (what: string, max: number) => z.array(z.number().int()).min(1).max(max).describe(`ID ${what}, до ${max}`);
export const page = {
  limit: z.number().int().min(1).max(10_000).optional().describe('Сколько объектов вернуть, по умолчанию 500'),
  offset: z.number().int().min(0).optional().describe('Сдвиг для следующей страницы (если в ответе LimitedBy)'),
};
export const items = (what: string) => z.array(z.record(z.string(), z.unknown())).min(1).max(1000).describe(what);

export function paging(a: { limit?: number; offset?: number }) {
  return { Limit: a.limit ?? 500, Offset: a.offset ?? 0 };
}

/** Drop undefined/empty-array keys so the API gets only what the agent set. */
export function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))) as Partial<T>;
}

/** Results of add/update/delete/suspend…: per-item Id or Errors/Warnings. Summarise for the agent. */
export function outcome(result: unknown, units?: string): unknown {
  const r = result as Record<string, unknown> | undefined;
  const key = r && Object.keys(r).find((k) => k.endsWith('Results'));
  if (!key) return units ? { result, units } : result;
  const rows = (r![key] as Array<{ Id?: number; Errors?: unknown[]; Warnings?: unknown[] }>) ?? [];
  const failed = rows.filter((x) => x.Errors?.length).length;
  return {
    summary: `успешно ${rows.length - failed} из ${rows.length}` + (failed ? `; ${failed} с ошибками — смотри Errors, остальные применены` : ''),
    [key]: rows,
    ...(units ? { units } : {}),
  };
}
