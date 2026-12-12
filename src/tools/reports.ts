import { z } from 'zod';
import { tool } from '../tool.ts';
import { reportName, TEXT_LIMIT } from '../direct.ts';
import { clientLogin, compact } from './common.ts';

const REPORT_TYPES = ['CAMPAIGN_PERFORMANCE_REPORT', 'ADGROUP_PERFORMANCE_REPORT', 'AD_PERFORMANCE_REPORT', 'CRITERIA_PERFORMANCE_REPORT',
  'SEARCH_QUERY_PERFORMANCE_REPORT', 'ACCOUNT_PERFORMANCE_REPORT', 'CUSTOM_REPORT', 'REACH_AND_FREQUENCY_PERFORMANCE_REPORT'] as const;
const RANGES = ['TODAY', 'YESTERDAY', 'LAST_3_DAYS', 'LAST_5_DAYS', 'LAST_7_DAYS', 'LAST_14_DAYS', 'LAST_30_DAYS', 'LAST_90_DAYS', 'LAST_365_DAYS',
  'THIS_WEEK_MON_TODAY', 'LAST_WEEK', 'LAST_BUSINESS_WEEK', 'THIS_MONTH', 'LAST_MONTH', 'ALL_TIME', 'CUSTOM_DATE', 'AUTO'] as const;

function trim(tsv: string, limit: number): string {
  if (tsv.length <= limit) return tsv;
  const lines = tsv.split('\n').filter(Boolean).length;
  const cut = tsv.slice(0, limit);
  const shown = cut.slice(0, cut.lastIndexOf('\n') + 1);
  return `${shown}\n[обрезано: показано ${shown.split('\n').filter(Boolean).length} из ${lines} строк (с заголовком). Сократи период, число полей или добавь фильтр/OrderBy+limit.]`;
}

export const reportTools = [
  tool({
    name: 'direct_report',
    title: 'Отчёт по статистике',
    kind: 'read',
    description: 'Статистика Директа (сервис Reports), ответ — TSV с заголовком, деньги в валюте с копейками (с НДС, если include_vat). ' +
      'Примеры полей: Date, CampaignName, CampaignId, AdGroupName, Criterion (фраза), Query (поисковый запрос), Impressions, Clicks, Ctr, Cost, AvgCpc, ' +
      'Conversions, CostPerConversion, ConversionRate, BounceRate, AvgImpressionPosition, Device, Age, Gender, LocationOfPresenceName, AdNetworkType. ' +
      'Тип задаёт группировку: CAMPAIGN_ (по кампаниям), ADGROUP_, AD_, CRITERIA_ (по фразам/условиям), SEARCH_QUERY_ (поисковые запросы — только офлайн, ждать дольше), CUSTOM_REPORT (любая). ' +
      'Если отчёт не успел — ответ ready:false и retry_in: вызови direct_report повторно с ТЕМИ ЖЕ параметрами через это время.',
    input: {
      report_type: z.enum(REPORT_TYPES),
      fields: z.array(z.string()).min(1).max(60).describe('Поля-столбцы (FieldNames), например ["Date","CampaignName","Clicks","Cost"]'),
      date_range: z.enum(RANGES).describe('Период; CUSTOM_DATE — с date_from/date_to'),
      date_from: z.string().optional().describe('YYYY-MM-DD для CUSTOM_DATE'),
      date_to: z.string().optional().describe('YYYY-MM-DD для CUSTOM_DATE'),
      filter: z.array(z.object({
        field: z.string(), operator: z.enum(['EQUALS', 'NOT_EQUALS', 'IN', 'NOT_IN', 'LESS_THAN', 'GREATER_THAN', 'STARTS_WITH_IGNORE_CASE',
          'DOES_NOT_START_WITH_IGNORE_CASE', 'STARTS_WITH_ANY_IGNORE_CASE', 'DOES_NOT_START_WITH_ALL_IGNORE_CASE']),
        values: z.array(z.string()).min(1),
      })).optional().describe('Фильтры (AND), например [{"field":"CampaignId","operator":"IN","values":["123"]}]'),
      order_by: z.array(z.object({ field: z.string(), desc: z.boolean().optional() })).optional(),
      limit: z.number().int().min(1).max(1_000_000).optional().describe('Сколько строк'),
      goals: z.array(z.string()).max(10).optional().describe('ID целей Метрики для Conversions по каждой цели'),
      attribution: z.array(z.enum(['LC', 'FCCD', 'LSCCD', 'AUTO'])).optional().describe('Модель атрибуции целей, по умолчанию LC'),
      include_vat: z.boolean().optional().describe('Суммы с НДС, по умолчанию да'),
      max_chars: z.number().int().min(1000).max(TEXT_LIMIT).optional(),
      client_login: clientLogin,
    },
    run: async (a, d) => {
      const def: Record<string, unknown> = compact({
        SelectionCriteria: compact({
          DateFrom: a.date_from, DateTo: a.date_to,
          Filter: a.filter?.map((f) => ({ Field: f.field, Operator: f.operator, Values: f.values })),
        }),
        Goals: a.goals, AttributionModels: a.attribution,
        FieldNames: a.fields,
        Page: a.limit ? { Limit: a.limit } : undefined,
        OrderBy: a.order_by?.map((o) => ({ Field: o.field, SortOrder: o.desc ? 'DESCENDING' : 'ASCENDING' })),
        ReportType: a.report_type, DateRangeType: a.date_range, Format: 'TSV',
        IncludeVAT: a.include_vat === false ? 'NO' : 'YES',
      });
      def.ReportName = reportName({ ...def, login: a.client_login ?? '' });
      const r = await d.report(def, { clientLogin: a.client_login });
      if (!r.ready) {
        return { ready: false, retry_in: r.retryIn, reports_in_queue: r.reportsInQueue,
          note: `Отчёт готовится офлайн. Через ${r.retryIn} с вызови direct_report с теми же параметрами.` };
      }
      return trim(r.tsv, a.max_chars ?? TEXT_LIMIT);
    },
  }),
];
