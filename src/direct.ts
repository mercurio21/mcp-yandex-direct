// Yandex Direct API v5 client (JSON). The user's OAuth token arrives with every request from the router;
// nothing is stored. Error texts are written for the agent: it never sees HTTP headers.
import { createHash } from 'node:crypto';

export const DIRECT_BASE = 'https://api.direct.yandex.com/json/v5';
const TIMEOUT_MS = 25_000;
const SNIPPET = 1500;
export const TEXT_LIMIT = 60_000;

export class DirectError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export type CallOptions = {
  /** Agency: login of the client whose data is read or changed (Client-Login header). */
  clientLogin?: string;
};

export type ReportResult =
  | { ready: true; tsv: string; units?: string }
  | { ready: false; retryIn: number; reportsInQueue?: string };

type DirectErrorBody = { error?: { request_id?: string; error_code?: number | string; error_string?: string; error_detail?: string } };

export class DirectClient {
  #token: string;
  #fetch: typeof fetch;
  #base: string;

  constructor(token: string, fetchImpl: typeof fetch = fetch, base = DIRECT_BASE) {
    this.#token = token;
    this.#fetch = fetchImpl;
    this.#base = base;
  }

  #headers(opts: CallOptions): Record<string, string> {
    const h: Record<string, string> = {
      authorization: `Bearer ${this.#token}`,
      'accept-language': 'ru',
      'content-type': 'application/json; charset=utf-8',
    };
    if (opts.clientLogin) h['client-login'] = opts.clientLogin;
    return h;
  }

  async #post(label: string, url: string, headers: Record<string, string>, body: unknown, write: boolean): Promise<Response> {
    try {
      return await this.#fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      const timeout = err instanceof Error && err.name === 'TimeoutError';
      throw new DirectError(
        `${label}: ${timeout ? `Директ не ответил за ${TIMEOUT_MS / 1000} с` : `сетевая ошибка (${String(err)})`}. ` +
        (write ? 'Изменение могло дойти до Директа: перед повтором прочитай объекты заново.' : 'Можно повторить через 10–30 секунд.'),
        504,
      );
    }
  }

  /** One JSON API call: POST /json/v5/<service> {method, params}. Returns result plus the Units header. */
  async call(service: string, method: string, params: unknown, opts: CallOptions = {}): Promise<{ result: unknown; units?: string }> {
    const label = `${service}.${method}`;
    const write = !/^(get|check|checkCampaigns|checkDictionaries|hasSearchVolume|deduplicate)$/.test(method);
    const res = await this.#post(label, `${this.#base}/${service}`, this.#headers(opts), { method, params }, write);
    const text = await res.text();
    let parsed: (DirectErrorBody & { result?: unknown }) | undefined;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    if (parsed?.error) throw new DirectError(describeError(parsed, res.status, label, write), res.status);
    if (!res.ok) throw new DirectError(describeError(parsed ?? {}, res.status, label, write, text), res.status);
    const units = res.headers.get('units') ?? undefined;
    return { result: parsed?.result ?? parsed ?? text.slice(0, SNIPPET), units };
  }

  /** Reports service: TSV. 200 = ready, 201/202 = queued offline (ask again with the same body after retryIn s). */
  async report(definition: Record<string, unknown>, opts: CallOptions & { waitMs?: number } = {}): Promise<ReportResult> {
    const label = 'Reports';
    const headers = {
      ...this.#headers(opts),
      processingmode: 'auto', returnmoneyinmicros: 'false', skipreportheader: 'true', skipreportsummary: 'true',
    };
    const deadline = Date.now() + (opts.waitMs ?? 20_000);
    for (;;) {
      const res = await this.#post(label, `${this.#base}/reports`, headers, { params: definition }, false);
      const text = await res.text();
      if (res.status === 200) return { ready: true, tsv: text, units: res.headers.get('units') ?? undefined };
      if (res.status === 201 || res.status === 202) {
        const raw = Number(res.headers.get('retryin'));
        const retryIn = Number.isFinite(raw) && raw >= 0 && res.headers.has('retryin') ? raw : 10;
        if (Date.now() + retryIn * 1000 > deadline) {
          return { ready: false, retryIn, reportsInQueue: res.headers.get('reportsinqueue') ?? undefined };
        }
        await new Promise((r) => setTimeout(r, retryIn * 1000));
        continue;
      }
      let parsed: DirectErrorBody = {};
      try { parsed = JSON.parse(text); } catch { /* not JSON */ }
      throw new DirectError(describeError(parsed, res.status, label, false, text), res.status);
    }
  }
}

/** Stable report name: the same parameters always ask for the same offline report. */
export function reportName(definition: unknown): string {
  return 'mcp-' + createHash('sha256').update(JSON.stringify(definition)).digest('hex').slice(0, 24);
}

export function describeError(body: DirectErrorBody, status: number, label: string, write: boolean, raw = ''): string {
  const e = body.error ?? {};
  const code = Number(e.error_code);
  const detail = [e.error_string, e.error_detail].filter(Boolean).join(': ') || raw.replace(/\s+/g, ' ').trim();
  const direct = detail ? ` Ответ Директа${Number.isFinite(code) ? ` (код ${code})` : ''}: ${detail.slice(0, SNIPPET)}` : '';
  const not = `${label}: запрос НЕ выполнен.`;
  switch (code) {
    case 53:
      return `${not} Директ не принял токен (ошибка авторизации). Повтор не поможет: пусть пользователь переподключит Яндекс Директ в роутере.${direct}`;
    case 52: case 1000: case 1001: case 1002:
      return `${not} Временная ошибка на стороне Директа. Повтори через 30–60 секунд.${direct}`;
    case 54:
      return `${not} Нет прав. Для агентства укажи client_login клиента (список — direct_agency_clients); у представителя «только чтение» изменения запрещены. Повтор не поможет.${direct}`;
    case 58:
      return `${not} Приложение, через которое выдан токен, не получило доступ к API Директа (заявка не подана или не одобрена). Это настраивает владелец приложения, повтор не поможет.${direct}`;
    case 513:
      return `${not} У этого логина нет аккаунта в Директе. Пусть пользователь войдёт в Директ под нужным логином или переподключит другой аккаунт.${direct}`;
    case 3000: case 3001:
      return `${not} Нет доступа к API или к методу: пользователь не принял условия API в настройках Директа (direct.yandex.ru → Настройки API) или метод недоступен этому типу аккаунта.${direct}`;
    case 152:
      return `${not} Закончились баллы API (суточный лимит рекламодателя). Сбрасываются раз в сутки; до этого не повторяй, предупреди пользователя.${direct}`;
    case 506:
      return `${not} Слишком много одновременных запросов. Делай запросы последовательно и повтори через 5–10 с.${direct}`;
    case 56:
      return `${not} Превышен лимит запросов к методу. Повтори через 60 с, затем удваивай паузу.${direct}`;
    case 8800:
      return `${not} Объект не найден: проверь id (и client_login для агентства).${direct}`;
    case 9300:
      return `${not} Слишком много объектов в одном запросе: разбей на части.${direct}`;
  }
  if (status === 429) return `${not} Директ ограничил частоту запросов. Повтори через 60 с, не в цикле.${direct}`;
  if (status >= 500) {
    return `${label}: ошибка на стороне Директа (HTTP ${status}).` +
      (write ? ' Изменение могло примениться: перед повтором проверь текущее состояние.' : ' Повтори через 30–60 секунд.') + direct;
  }
  return `${not} Директ отклонил параметры. Исправь их по тексту ошибки; повтор без изменений не поможет.${direct}`;
}
