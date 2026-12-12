# mcp-yandex-direct

MCP-сервер для [API Яндекс Директа v5](https://yandex.ru/dev/direct/doc/ru/): 35 инструментов — аккаунт и клиенты агентства,
кампании, группы, объявления, ключевые фразы, ставки и торги, статистика (Reports, TSV), справочники регионов/валют, заявки, проверка изменений.

Stateless Streamable HTTP, работает в Yandex Cloud Function за API Gateway (как `mcp-yandex-metrika` / `mcp-yandex-webmaster`).

## Авторизация

Ключей на сервере нет. OAuth-токен пользователя (Яндекс ID, право `direct:api`) приходит с каждым запросом:

- `Authorization: Bearer <токен>` — так шлёт роутер LiteLLM после входа через OAuth (приложение роутера);
- `Authorization: OAuth <токен>` или `X-Yandex-Oauth-Token: <токен>` — для прямого использования.

Приложению, через которое выдан токен, нужна одобренная заявка на доступ к API Директа
(direct.yandex.ru → Инструменты → API → Мои заявки), иначе Директ отвечает ошибкой 58.
Агентство передаёт логин клиента в `client_login` (заголовок `Client-Login`).

## Инструменты

| Группа | Инструменты |
|---|---|
| Аккаунт | `direct_account`, `direct_agency_clients`, `direct_dictionaries`, `direct_changes_check`, `direct_has_search_volume`, `direct_leads` |
| Кампании | `direct_campaigns_list`, `_update`, `_suspend`, `_resume`, `_archive`, `_unarchive`, `_delete` |
| Группы | `direct_adgroups_list`, `_add`, `_update`, `_delete` |
| Объявления | `direct_ads_list`, `_add`, `_update`, `_moderate`, `_suspend`, `_resume`, `_archive`, `_unarchive`, `_delete` |
| Фразы и ставки | `direct_keywords_list`, `_add`, `_update`, `_suspend`, `_resume`, `_delete`, `direct_bids_get`, `direct_bids_set` |
| Статистика | `direct_report` |

Изменяющие инструменты помечены `readOnlyHint: false`, удаления — `destructiveHint: true`.
Ошибки Директа переводятся в текст для агента: можно ли повторять (баллы API — код 152, частота — 56/506),
нужно ли переподключение (53), не хватает ли прав/`client_login` (54), не одобрено ли приложение (58).
Отчёты: режим `auto`, деньги в валюте, стабильное `ReportName`; если отчёт готовится офлайн дольше 20 с —
ответ `ready:false, retry_in`, агент повторяет вызов с теми же параметрами.

## Разработка

```
npm install
npm run check && npm test && npm run build   # dist/index.js
npm run dev                                   # http://localhost:8080/mcp
```

CI (`.github/workflows/deploy.yml`) на push в `main`: typecheck, тесты, сборка, деплой функции и шлюза, smoke-тест.
Переменные: `YC_FOLDER_ID`, `YC_FUNCTION_NAME`, `YC_GATEWAY_NAME`; секрет `YC_SA_JSON_CREDENTIALS` (сервисный аккаунт-деплоер).
