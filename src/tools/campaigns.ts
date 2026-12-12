import { z } from 'zod';
import { tool, type Kind } from '../tool.ts';
import { clientLogin, compact, ids, items, outcome, page, paging } from './common.ts';

const CAMPAIGN_FIELDS = ['Id', 'Name', 'Type', 'Status', 'State', 'StatusPayment', 'StatusClarification', 'StartDate', 'EndDate',
  'DailyBudget', 'Currency', 'Funds', 'Statistics', 'NegativeKeywords', 'TimeTargeting', 'ClientInfo'] as const;
const STRATEGY = ['BiddingStrategy', 'CounterIds', 'PriorityGoals', 'Settings'] as const;

/** suspend / resume / archive / unarchive / delete share one shape: SelectionCriteria.Ids. */
function idsAction(service: string, noun: string, max: number, method: string, kind: Kind, title: string, description: string) {
  return tool({
    name: `direct_${service}_${method}`,
    title,
    kind,
    description,
    input: { ids: ids(noun, max), client_login: clientLogin },
    run: async (a, d) => {
      const { result, units } = await d.call(service, method, { SelectionCriteria: { Ids: a.ids } }, { clientLogin: a.client_login });
      return outcome(result, units);
    },
  });
}

export const campaignTools = [
  tool({
    name: 'direct_campaigns_list',
    title: 'Кампании',
    kind: 'read',
    description: 'Кампании: id, название, тип, статус/состояние (ON, SUSPENDED, ENDED…), дневной бюджет, деньги, клики и показы за всё время. ' +
      'with_strategy — добавить стратегию, счётчики Метрики, ключевые цели и настройки (больше текста). Без фильтров — все кампании.',
    input: {
      ids: z.array(z.number().int()).max(1000).optional(),
      states: z.array(z.enum(['ON', 'OFF', 'SUSPENDED', 'ENDED', 'ARCHIVED', 'CONVERTED'])).optional().describe('Состояние: ON — идут показы'),
      types: z.array(z.enum(['TEXT_CAMPAIGN', 'UNIFIED_CAMPAIGN', 'MOBILE_APP_CAMPAIGN', 'CPM_BANNER_CAMPAIGN'])).optional(),
      with_strategy: z.boolean().optional(),
      client_login: clientLogin, ...page,
    },
    run: async (a, d) => {
      const extra = a.with_strategy ? {
        TextCampaignFieldNames: STRATEGY, UnifiedCampaignFieldNames: STRATEGY,
        MobileAppCampaignFieldNames: ['BiddingStrategy', 'Settings'], CpmBannerCampaignFieldNames: ['BiddingStrategy', 'CounterIds', 'Settings'],
      } : {};
      return (await d.call('campaigns', 'get', {
        SelectionCriteria: compact({ Ids: a.ids, States: a.states, Types: a.types }),
        FieldNames: CAMPAIGN_FIELDS, ...extra, Page: paging(a),
      }, { clientLogin: a.client_login })).result;
    },
  }),
  tool({
    name: 'direct_campaigns_update',
    title: 'Изменить кампании',
    kind: 'write',
    description: 'Меняет параметры кампаний (campaigns.update). Каждый элемент — объект CampaignUpdateItem API Директа с Id, например ' +
      '{"Id":123,"Name":"…"}, {"Id":123,"DailyBudget":{"Amount":500000000,"Mode":"STANDARD"}} (деньги в микроединицах: 500 ₽ = 500000000), ' +
      '{"Id":123,"NegativeKeywords":{"Items":["бесплатно"]}} (заменяет список целиком), стратегия — {"Id":123,"TextCampaign":{"BiddingStrategy":{…}}}. ' +
      'Передавай только меняемые поля. Только по просьбе пользователя.',
    input: { campaigns: items('Кампании CampaignUpdateItem, до 10'), client_login: clientLogin },
    run: async (a, d) => {
      const { result, units } = await d.call('campaigns', 'update', { Campaigns: a.campaigns }, { clientLogin: a.client_login });
      return outcome(result, units);
    },
  }),
  idsAction('campaigns', 'кампаний', 1000, 'suspend', 'write', 'Остановить кампании', 'Останавливает показы кампаний (обратимо: direct_campaigns_resume).'),
  idsAction('campaigns', 'кампаний', 1000, 'resume', 'write', 'Запустить кампании', 'Возобновляет показы остановленных кампаний.'),
  idsAction('campaigns', 'кампаний', 1000, 'archive', 'write', 'Архивировать кампании', 'Переносит остановленные кампании в архив (обратимо: direct_campaigns_unarchive).'),
  idsAction('campaigns', 'кампаний', 1000, 'unarchive', 'write', 'Вернуть из архива', 'Возвращает кампании из архива (остаются остановленными).'),
  idsAction('campaigns', 'кампаний', 1000, 'delete', 'destructive', 'Удалить кампании',
    'Удаляет кампании-черновики или без показов. Необратимо; обычно вместо этого архивируют. Только по явной просьбе пользователя.'),
];

export const adGroupTools = [
  tool({
    name: 'direct_adgroups_list',
    title: 'Группы объявлений',
    kind: 'read',
    description: 'Группы объявлений кампаний: id, название, регионы показа, минус-фразы, статус, тип.',
    input: {
      campaign_ids: z.array(z.number().int()).max(10).optional().describe('Кампании, до 10'),
      ids: z.array(z.number().int()).max(10_000).optional(),
      client_login: clientLogin, ...page,
    },
    run: async (a, d) => (await d.call('adgroups', 'get', {
      SelectionCriteria: compact({ CampaignIds: a.campaign_ids, Ids: a.ids }),
      FieldNames: ['Id', 'Name', 'CampaignId', 'RegionIds', 'NegativeKeywords', 'TrackingParams', 'Status', 'ServingStatus', 'Type', 'Subtype'],
      Page: paging(a),
    }, { clientLogin: a.client_login })).result,
  }),
  tool({
    name: 'direct_adgroups_add',
    title: 'Создать группы',
    kind: 'write',
    description: 'Создаёт группы объявлений (adgroups.add). Элемент: {"Name":"…","CampaignId":123,"RegionIds":[213]} (+ NegativeKeywords, TrackingParams). ' +
      'Регионы — из direct_dictionaries GeoRegions. Дальше добавь объявления и фразы.',
    input: { adgroups: items('Группы AdGroupAddItem, до 1000'), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('adgroups', 'add', { AdGroups: a.adgroups }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  }),
  tool({
    name: 'direct_adgroups_update',
    title: 'Изменить группы',
    kind: 'write',
    description: 'Меняет группы (adgroups.update): {"Id":…,"Name"|"RegionIds"|"NegativeKeywords":{"Items":[…]}|"TrackingParams"}. Списки заменяются целиком.',
    input: { adgroups: items('Группы AdGroupUpdateItem с Id'), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('adgroups', 'update', { AdGroups: a.adgroups }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  }),
  idsAction('adgroups', 'групп', 10_000, 'delete', 'destructive', 'Удалить группы', 'Удаляет группы без объявлений или с черновиками. Необратимо.'),
];
