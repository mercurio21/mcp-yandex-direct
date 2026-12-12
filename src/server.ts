import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { DirectClient } from './direct.ts';
import { register } from './tool.ts';
import { accountTools } from './tools/account.ts';
import { adGroupTools, campaignTools } from './tools/campaigns.ts';
import { adTools, keywordTools } from './tools/ads.ts';
import { reportTools } from './tools/reports.ts';

export const ALL_TOOLS = [...accountTools, ...campaignTools, ...adGroupTools, ...adTools, ...keywordTools, ...reportTools];

const INSTRUCTIONS = 'Яндекс Директ: кампании, группы, объявления, ключевые фразы, ставки, статистика (Reports), справочники регионов. ' +
  'Начинай с direct_account: если это агентство, бери логины клиентов из direct_agency_clients и передавай client_login. ' +
  'Деньги в API — в микроединицах (×1 000 000), кроме direct_report (там в валюте). ' +
  'Любые изменения (бюджеты, ставки, остановка, тексты) — только по просьбе пользователя: они тратят деньги клиента. ' +
  'Запросы расходуют суточные баллы API; при ошибке читай её текст — там сказано, можно ли повторить.';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** The router signs the user in with Yandex ID (OAuth) and sends `Authorization: Bearer <token>`;
 *  X-Yandex-Oauth-Token (key-style BYOK, as in mcp-yandex-webmaster) is accepted too. */
export function tokenFrom(req: Request): string | undefined {
  const byok = req.headers.get('x-yandex-oauth-token')?.trim();
  if (byok) return byok.replace(/^(?:OAuth|Bearer)\s+/i, '');
  const h = req.headers.get('authorization')?.trim();
  if (!h) return undefined;
  const m = /^(?:OAuth|Bearer)\s+(.+)$/i.exec(h);
  const t = (m ? m[1] : h).trim();
  return t || undefined;
}

export async function handleMcp(req: Request, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (req.method !== 'POST') {
    return json(405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: stateless server, POST only' }, id: null });
  }
  const token = tokenFrom(req);
  if (!token) {
    return json(401, {
      jsonrpc: '2.0', id: null,
      error: { code: -32001, message: 'Нет токена Яндекс Директа: нужен Authorization: Bearer <OAuth-токен Яндекс ID с правом direct:api> (вход через роутер).' },
    });
  }
  const server = new McpServer({ name: 'yandex-direct', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  register(server, new DirectClient(token, fetchImpl), ALL_TOOLS);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close();
  }
}
