import { z } from 'zod';
import { tool } from '../tool.ts';
import { clientLogin, compact, ids, items, outcome, page, paging } from './common.ts';

function act(method: string, title: string, description: string, kind: 'write' | 'destructive' = 'write') {
  return tool({
    name: `direct_ads_${method}`, title, kind, description,
    input: { ids: ids('объявлений', 10_000), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('ads', method, { SelectionCriteria: { Ids: a.ids } }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  });
}

export const adTools = [
  tool({
    name: 'direct_ads_list',
    title: 'Объявления',
    kind: 'read',
    description: 'Объявления: id, группа, кампания, статус модерации и причина отклонения (StatusClarification), состояние, тип; для текстовых — заголовки, текст, ссылка.',
    input: {
      campaign_ids: z.array(z.number().int()).max(10).optional(),
      adgroup_ids: z.array(z.number().int()).max(1000).optional(),
      ids: z.array(z.number().int()).max(10_000).optional(),
      states: z.array(z.enum(['ON', 'OFF', 'SUSPENDED', 'OFF_BY_MONITORING', 'ARCHIVED'])).optional(),
      statuses: z.array(z.enum(['ACCEPTED', 'DRAFT', 'MODERATION', 'PREACCEPTED', 'REJECTED'])).optional().describe('REJECTED — отклонённые модерацией'),
      client_login: clientLogin, ...page,
    },
    run: async (a, d) => (await d.call('ads', 'get', {
      SelectionCriteria: compact({ CampaignIds: a.campaign_ids, AdGroupIds: a.adgroup_ids, Ids: a.ids, States: a.states, Statuses: a.statuses }),
      FieldNames: ['Id', 'AdGroupId', 'CampaignId', 'Status', 'StatusClarification', 'State', 'Type', 'Subtype', 'AgeLabel'],
      TextAdFieldNames: ['Title', 'Title2', 'Text', 'Href', 'DisplayUrlPath', 'Mobile', 'SitelinkSetId', 'VCardId', 'AdImageHash'],
      Page: paging(a),
    }, { clientLogin: a.client_login })).result,
  }),
  tool({
    name: 'direct_ads_add',
    title: 'Создать объявления',
    kind: 'write',
    description: 'Создаёт объявления-черновики (ads.add). Текстовое: {"AdGroupId":1,"TextAd":{"Title":"до 56 симв.","Title2":"до 30","Text":"до 81","Href":"https://…","Mobile":"NO"}}. ' +
      'После создания отправь на модерацию: direct_ads_moderate.',
    input: { ads: items('Объявления AdAddItem, до 1000'), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('ads', 'add', { Ads: a.ads }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  }),
  tool({
    name: 'direct_ads_update',
    title: 'Изменить объявления',
    kind: 'write',
    description: 'Меняет объявления (ads.update): {"Id":…,"TextAd":{"Title":"…","Text":"…","Href":"…"}}. Изменённое объявление уходит на повторную модерацию.',
    input: { ads: items('Объявления AdUpdateItem с Id'), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('ads', 'update', { Ads: a.ads }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  }),
  act('moderate', 'Отправить на модерацию', 'Отправляет черновики объявлений на модерацию.'),
  act('suspend', 'Остановить объявления', 'Останавливает показы объявлений (обратимо: direct_ads_resume).'),
  act('resume', 'Запустить объявления', 'Возобновляет показы остановленных объявлений.'),
  act('archive', 'Архивировать объявления', 'Переносит остановленные объявления в архив.'),
  act('unarchive', 'Вернуть объявления из архива', 'Возвращает объявления из архива.'),
  act('delete', 'Удалить объявления', 'Удаляет черновики и отклонённые объявления. Необратимо.', 'destructive'),
];

export const keywordTools = [
  tool({
    name: 'direct_keywords_list',
    title: 'Ключевые фразы',
    kind: 'read',
    description: 'Ключевые фразы и автотаргетинги: текст, ставки (в валюте ×1 000 000), состояние, статус, клики/показы за 28 дней (StatisticsSearch/Network), продуктивность.',
    input: {
      campaign_ids: z.array(z.number().int()).max(10).optional(),
      adgroup_ids: z.array(z.number().int()).max(1000).optional(),
      ids: z.array(z.number().int()).max(10_000).optional(),
      states: z.array(z.enum(['ON', 'OFF', 'SUSPENDED'])).optional(),
      client_login: clientLogin, ...page,
    },
    run: async (a, d) => (await d.call('keywords', 'get', {
      SelectionCriteria: compact({ CampaignIds: a.campaign_ids, AdGroupIds: a.adgroup_ids, Ids: a.ids, States: a.states }),
      FieldNames: ['Id', 'Keyword', 'AdGroupId', 'CampaignId', 'State', 'Status', 'ServingStatus', 'Bid', 'ContextBid',
        'StrategyPriority', 'Productivity', 'StatisticsSearch', 'StatisticsNetwork', 'UserParam1', 'UserParam2'],
      Page: paging(a),
    }, { clientLogin: a.client_login })).result,
  }),
  tool({
    name: 'direct_keywords_add',
    title: 'Добавить фразы',
    kind: 'write',
    description: 'Добавляет ключевые фразы (keywords.add): {"AdGroupId":1,"Keyword":"купить диван -бесплатно"} (+ Bid/ContextBid в микроединицах для ручной стратегии). ' +
      'Фраза до 7 слов; минус-слова через « -».',
    input: { keywords: items('Фразы KeywordAddItem, до 1000'), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('keywords', 'add', { Keywords: a.keywords }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  }),
  tool({
    name: 'direct_keywords_update',
    title: 'Изменить фразы',
    kind: 'write',
    description: 'Меняет текст фраз (keywords.update): {"Id":…,"Keyword":"…"}. Статистика фразы при смене текста обнуляется. Ставки — direct_bids_set.',
    input: { keywords: items('Фразы KeywordUpdateItem с Id'), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('keywords', 'update', { Keywords: a.keywords }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  }),
  ...(['suspend', 'resume'] as const).map((m) => tool({
    name: `direct_keywords_${m}`,
    title: m === 'suspend' ? 'Остановить фразы' : 'Запустить фразы',
    kind: 'write',
    description: m === 'suspend' ? 'Останавливает показы по ключевым фразам (обратимо).' : 'Возобновляет показы по остановленным фразам.',
    input: { ids: ids('фраз', 10_000), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('keywords', m, { SelectionCriteria: { Ids: a.ids } }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  })),
  tool({
    name: 'direct_keywords_delete',
    title: 'Удалить фразы',
    kind: 'destructive',
    description: 'Удаляет ключевые фразы вместе с их статистикой. Необратимо; вместо этого можно остановить.',
    input: { ids: ids('фраз', 10_000), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('keywords', 'delete', { SelectionCriteria: { Ids: a.ids } }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  }),
  tool({
    name: 'direct_bids_get',
    title: 'Ставки и торги',
    kind: 'read',
    description: 'Ставки фраз и данные торгов на поиске (AuctionBids: ставка → списываемая цена → трафик) и в сетях (Coverage). Деньги ×1 000 000.',
    input: {
      campaign_ids: z.array(z.number().int()).max(10).optional(),
      adgroup_ids: z.array(z.number().int()).max(1000).optional(),
      keyword_ids: z.array(z.number().int()).max(10_000).optional(),
      auction: z.boolean().optional().describe('Добавить торги на поиске (не для кампаний без показов на поиске)'),
      client_login: clientLogin, ...page,
    },
    run: async (a, d) => (await d.call('keywordbids', 'get', {
      SelectionCriteria: compact({ CampaignIds: a.campaign_ids, AdGroupIds: a.adgroup_ids, KeywordIds: a.keyword_ids }),
      FieldNames: ['KeywordId', 'AdGroupId', 'CampaignId', 'ServingStatus', 'StrategyPriority'],
      SearchFieldNames: a.auction ? ['Bid', 'AuctionBids'] : ['Bid'],
      NetworkFieldNames: ['Bid', 'Coverage'],
      Page: paging(a),
    }, { clientLogin: a.client_login })).result,
  }),
  tool({
    name: 'direct_bids_set',
    title: 'Назначить ставки',
    kind: 'write',
    description: 'Ставки для ручной стратегии (keywordbids.set). Элемент — одно из KeywordId / AdGroupId / CampaignId и SearchBid и/или NetworkBid в микроединицах ' +
      '(15 ₽ = 15000000), например {"KeywordId":1,"SearchBid":15000000}. При автостратегии ставки не меняются (ошибка 9601). Тратит деньги клиента — только по просьбе.',
    input: { bids: items('Ставки KeywordBidSetItem'), client_login: clientLogin },
    run: async (a, d) => { const r = await d.call('keywordbids', 'set', { KeywordBids: a.bids }, { clientLogin: a.client_login }); return outcome(r.result, r.units); },
  }),
];
