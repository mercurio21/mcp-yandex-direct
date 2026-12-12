import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcp, ALL_TOOLS, tokenFrom } from '../src/server.ts';
import { handler } from '../src/handler.ts';
import { DirectClient } from '../src/direct.ts';

type Call = { url: URL; headers: Headers; body: any };

function fakeDirect(routes: Record<string, (c: Call) => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const c: Call = { url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? '{}')) };
    calls.push(c);
    const service = url.pathname.split('/').pop()!;
    const key = c.body.method ? `${service}.${c.body.method}` : service;
    const h = routes[key];
    return h ? h(c) : Response.json({ error: { error_code: 55, error_string: 'Операция не найдена' } });
  };
  return { impl, calls };
}
const ok = (result: unknown, units = '10/20000/64000') => Response.json({ result }, { headers: { units } });

function rpc(method: string, params: unknown, auth: string | null = 'Bearer tok'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (auth) headers.authorization = auth;
  return new Request('http://x/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
}
const call = (name: string, args: unknown) => rpc('tools/call', { name, arguments: args });
async function run(name: string, args: unknown, f: ReturnType<typeof fakeDirect>) {
  const b = await (await handleMcp(call(name, args), f.impl)).json();
  return b.result as { isError?: boolean; content: Array<{ text: string }> };
}

test('tools/list: every tool, unique, annotated', async () => {
  const tools = (await (await handleMcp(rpc('tools/list', {}))).json()).result.tools as Array<{ name: string; annotations: any }>;
  assert.equal(tools.length, ALL_TOOLS.length);
  assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
  assert.ok(tools.every((t) => t.name.startsWith('direct_')));
  assert.equal(tools.find((t) => t.name === 'direct_campaigns_list')!.annotations.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === 'direct_bids_set')!.annotations.readOnlyHint, false);
  assert.equal(tools.find((t) => t.name === 'direct_campaigns_delete')!.annotations.destructiveHint, true);
});

test('missing token → 401; Bearer, OAuth, X-Yandex-Oauth-Token accepted', async () => {
  const res = await handleMcp(rpc('tools/list', {}, null));
  assert.equal(res.status, 401);
  const r = (h: Record<string, string>) => new Request('http://x', { headers: h });
  assert.equal(tokenFrom(r({ authorization: 'Bearer y0_a' })), 'y0_a');
  assert.equal(tokenFrom(r({ authorization: 'OAuth y0_a' })), 'y0_a');
  assert.equal(tokenFrom(r({ 'x-yandex-oauth-token': 'y0_b' })), 'y0_b');
});

test('campaigns.get: JSON v5 call with Bearer, Client-Login and the selection', async () => {
  const f = fakeDirect({ 'campaigns.get': () => ok({ Campaigns: [{ Id: 1, Name: 'Брендовая', State: 'ON' }] }) });
  const r = await run('direct_campaigns_list', { states: ['ON'], client_login: 'client-1' }, f);
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /Брендовая/);
  const c = f.calls[0];
  assert.equal(c.url.href, 'https://api.direct.yandex.com/json/v5/campaigns');
  assert.equal(c.headers.get('authorization'), 'Bearer tok');
  assert.equal(c.headers.get('client-login'), 'client-1');
  assert.deepEqual(c.body.params.SelectionCriteria, { States: ['ON'] });
  assert.deepEqual(c.body.params.Page, { Limit: 500, Offset: 0 });
});

test('no client_login → no Client-Login header, empty criteria object', async () => {
  const f = fakeDirect({ 'campaigns.get': () => ok({ Campaigns: [] }) });
  await run('direct_campaigns_list', {}, f);
  assert.equal(f.calls[0].headers.get('client-login'), null);
  assert.deepEqual(f.calls[0].body.params.SelectionCriteria, {});
});

test('suspend: per-item errors are summarised, call not marked failed', async () => {
  const f = fakeDirect({ 'campaigns.suspend': () => ok({ SuspendResults: [{ Id: 1 }, { Errors: [{ Code: 8800, Message: 'Объект не найден' }] }] }) });
  const r = await run('direct_campaigns_suspend', { ids: [1, 2] }, f);
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /успешно 1 из 2/);
  assert.match(r.content[0].text, /20000\/64000/);
  assert.deepEqual(f.calls[0].body.params, { SelectionCriteria: { Ids: [1, 2] } });
});

test('error 53 (bad token) → reconnect advice, isError', async () => {
  const f = fakeDirect({ 'clients.get': () => Response.json({ error: { error_code: 53, error_string: 'Ошибка авторизации', error_detail: 'Недействительный OAuth-токен' } }) });
  const r = await run('direct_account', {}, f);
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /переподключит/);
  assert.match(r.content[0].text, /код 53/);
});

test('error 152 (no API points) → do not retry today', async () => {
  const f = fakeDirect({ 'keywords.get': () => Response.json({ error: { error_code: 152, error_string: 'Недостаточно баллов' } }) });
  const r = await run('direct_keywords_list', { campaign_ids: [1] }, f);
  assert.match(r.content[0].text, /баллы API/);
});

test('error 58 (app not approved for Direct API) is explained', async () => {
  const f = fakeDirect({ 'clients.get': () => Response.json({ error: { error_code: 58, error_string: 'Незавершенная регистрация' } }) });
  assert.match((await run('direct_account', {}, f)).content[0].text, /заявка/);
});

test('report ready online: TSV, headers for money and stable name', async () => {
  const f = fakeDirect({ reports: () => new Response('Date\tClicks\tCost\n2026-12-01\t10\t123.45\n', { status: 200 }) });
  const args = { report_type: 'CAMPAIGN_PERFORMANCE_REPORT', fields: ['Date', 'Clicks', 'Cost'], date_range: 'LAST_7_DAYS' };
  const r = await run('direct_report', args, f);
  assert.match(r.content[0].text, /123\.45/);
  const c = f.calls[0];
  assert.equal(c.url.pathname, '/json/v5/reports');
  assert.equal(c.headers.get('returnmoneyinmicros'), 'false');
  assert.equal(c.headers.get('processingmode'), 'auto');
  assert.equal(c.body.params.Format, 'TSV');
  assert.equal(c.body.params.IncludeVAT, 'YES');
  await run('direct_report', args, f);
  assert.equal(f.calls[1].body.params.ReportName, c.body.params.ReportName);
});

test('report queued offline beyond the wait → ready:false with retry_in', async () => {
  const f = fakeDirect({ reports: () => new Response('', { status: 201, headers: { retryIn: '60', reportsInQueue: '1' } }) });
  const r = await run('direct_report', { report_type: 'SEARCH_QUERY_PERFORMANCE_REPORT', fields: ['Query', 'Clicks'], date_range: 'LAST_30_DAYS' }, f);
  const body = JSON.parse(r.content[0].text);
  assert.equal(body.ready, false);
  assert.equal(body.retry_in, 60);
});

test('report polls while within the wait budget', async () => {
  let n = 0;
  const f = fakeDirect({ reports: () => (++n === 1 ? new Response('', { status: 201, headers: { retryIn: '0' } }) : new Response('A\n1\n')) });
  const r = await new DirectClient('t', f.impl).report({ ReportName: 'x' }, { waitMs: 5000 });
  assert.equal(r.ready, true);
  assert.equal(n, 2);
});

test('dictionaries search filters entries', async () => {
  const f = fakeDirect({ 'dictionaries.get': () => ok({ GeoRegions: [{ GeoRegionId: 54, GeoRegionName: 'Екатеринбург' }, { GeoRegionId: 213, GeoRegionName: 'Москва' }] }) });
  const r = await run('direct_dictionaries', { names: ['GeoRegions'], search: 'екатер' }, f);
  assert.match(r.content[0].text, /54/);
  assert.doesNotMatch(r.content[0].text, /Москва/);
});

test('report HTTP 400 → readable error', async () => {
  const f = fakeDirect({ reports: () => Response.json({ error: { error_code: 4000, error_string: 'Неверный параметр', error_detail: 'Поле Foo недопустимо' } }, { status: 400 }) });
  const r = await run('direct_report', { report_type: 'CUSTOM_REPORT', fields: ['Foo'], date_range: 'TODAY' }, f);
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /Foo/);
});

test('YC handler: gateway event → MCP response', async () => {
  const res = await handler({ httpMethod: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer x' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).result.tools.length, ALL_TOOLS.length);
});
