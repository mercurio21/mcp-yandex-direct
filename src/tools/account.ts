import { z } from 'zod';
import { tool } from '../tool.ts';
import { clientLogin, compact, page, paging } from './common.ts';

const CLIENT_FIELDS = ['ClientId', 'Login', 'ClientInfo', 'Currency', 'Type', 'Archived', 'AccountQuality', 'Restrictions', 'Grants', 'Settings', 'AvailableCampaignTypes', 'Representatives', 'CreatedAt', 'VatRate'] as const;

export const accountTools = [
  tool({
    name: 'direct_account',
    title: 'Аккаунт Директа',
    kind: 'read',
    description: 'Кто подключён: логин, валюта, тип (рекламодатель или агентство), ограничения API, права. Начинай с него. ' +
      'Если Type = AGENCY — кампании принадлежат клиентам: возьми их логины из direct_agency_clients и передавай client_login.',
    input: { client_login: clientLogin },
    run: async (a, d) => (await d.call('clients', 'get', { FieldNames: CLIENT_FIELDS }, { clientLogin: a.client_login })).result,
  }),
  tool({
    name: 'direct_agency_clients',
    title: 'Клиенты агентства',
    kind: 'read',
    description: 'Список клиентов агентства (логины для client_login). Только для агентских аккаунтов.',
    input: { archived: z.boolean().optional().describe('true — архивные, false — активные; по умолчанию все'), ...page },
    run: async (a, d) => (await d.call('agencyclients', 'get', {
      SelectionCriteria: compact({ Archived: a.archived === undefined ? undefined : a.archived ? 'YES' : 'NO' }),
      FieldNames: ['ClientId', 'Login', 'ClientInfo', 'Currency', 'Archived', 'Grants'],
      Page: paging(a),
    })).result,
  }),
  tool({
    name: 'direct_dictionaries',
    title: 'Справочники',
    kind: 'read',
    description: 'Справочники Директа: GeoRegions (ID регионов для таргетинга), Currencies (мин. ставки и бюджеты по валютам), Constants (лимиты длин текстов), TimeZones, Interests и др. ' +
      'GeoRegions большой: проси только нужное.',
    input: {
      names: z.array(z.enum(['Currencies', 'MetroStations', 'GeoRegions', 'GeoRegionNames', 'TimeZones', 'Constants', 'AdCategories',
        'OperationSystemVersions', 'ProductivityAssertions', 'SupplySidePlatforms', 'Interests', 'AudienceCriteriaTypes',
        'AudienceDemographicProfiles', 'AudienceInterests', 'FilterSchemas'])).min(1).describe('Какие справочники'),
      search: z.string().optional().describe('Оставить только записи, где встречается этот текст (например «Екатеринбург»)'),
    },
    run: async (a, d) => {
      const { result } = await d.call('dictionaries', 'get', { DictionaryNames: a.names });
      if (!a.search) return result;
      const q = a.search.toLowerCase();
      return Object.fromEntries(Object.entries(result as Record<string, unknown[]>).map(([k, v]) =>
        [k, Array.isArray(v) ? v.filter((x) => JSON.stringify(x).toLowerCase().includes(q)) : v]));
    },
  }),
  tool({
    name: 'direct_changes_check',
    title: 'Что изменилось',
    kind: 'read',
    description: 'Есть ли изменения в кампаниях, группах, объявлениях и статистике с момента timestamp (из прошлого ответа Timestamp). ' +
      'Без campaign_ids — проверяет кампании целиком (checkCampaigns).',
    input: {
      timestamp: z.string().describe('Время в формате 2026-12-01T00:00:00Z'),
      campaign_ids: z.array(z.number().int()).max(3000).optional(),
      client_login: clientLogin,
    },
    run: async (a, d) => (a.campaign_ids?.length
      ? await d.call('changes', 'check', { CampaignIds: a.campaign_ids, Timestamp: a.timestamp, FieldNames: ['CampaignIds', 'AdGroupIds', 'AdIds', 'CampaignsStat'] }, { clientLogin: a.client_login })
      : await d.call('changes', 'checkCampaigns', { Timestamp: a.timestamp }, { clientLogin: a.client_login })).result,
  }),
  tool({
    name: 'direct_has_search_volume',
    title: 'Есть ли показы по фразам',
    kind: 'read',
    description: 'Предварительный прогноз: будут ли показы по ключевым фразам в регионах, по типам устройств. Для подбора фраз; объёмы — в Wordstat. Не больше 20 запросов в минуту.',
    input: {
      keywords: z.array(z.string()).min(1).max(10_000),
      region_ids: z.array(z.number().int()).min(1).describe('ID регионов (direct_dictionaries GeoRegions), например 225 — Россия'),
      client_login: clientLogin,
    },
    run: async (a, d) => (await d.call('keywordsresearch', 'hasSearchVolume', {
      SelectionCriteria: { Keywords: a.keywords, RegionIds: a.region_ids },
      FieldNames: ['Keyword', 'RegionIds', 'AllDevices', 'MobilePhones', 'Tablets', 'Desktops'],
    }, { clientLogin: a.client_login })).result,
  }),
  tool({
    name: 'direct_leads',
    title: 'Заявки с лендингов',
    kind: 'read',
    description: 'Заявки (лиды) с турбо-страниц/лендингов Директа за период.',
    input: {
      turbo_page_ids: z.array(z.number().int()).min(1).max(100),
      from: z.string().optional().describe('Начало, 2026-12-01T00:00:00Z'),
      to: z.string().optional().describe('Конец, 2026-12-31T23:59:59Z'),
      client_login: clientLogin, ...page,
    },
    run: async (a, d) => (await d.call('leads', 'get', {
      SelectionCriteria: compact({ TurboPageIds: a.turbo_page_ids, DateTimeFrom: a.from, DateTimeTo: a.to }),
      FieldNames: ['Id', 'SubmittedAt', 'TurboPageId', 'TurboPageName', 'Data', 'TrackingParams'],
      Page: paging(a),
    }, { clientLogin: a.client_login })).result,
  }),
];
