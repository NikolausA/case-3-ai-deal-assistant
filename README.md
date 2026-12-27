# AI-разбор переписки по сделке в Битрикс24

Сервис принимает историю сообщений по сделке (`POST /webhooks/deal-analyze`), маскирует российские номера телефонов и email до отправки в LLM, запрашивает разбор через OpenAI-совместимый API (локальный шлюз OmniRoute, `temperature: 0`), проверяет ответ строгой `zod`-схемой и в боевом режиме обновляет комментарий сделки в Битрикс24 (`crm.deal.update.json`).

## Какую задачу бизнеса решает

- Экономит время менеджера и РОПа: за секунды выделяет бюджет, суть запроса и следующий шаг из длинной переписки.
- Снижает риск передачи персональных данных во внешнюю модель (маскирование телефонов РФ и email до вызова LLM).
- Исключает запись невалидного ответа модели в CRM за счёт строгой проверки через `zod`.
- Позволяет безопасно тестировать интеграцию без правки реальных сделок (`DRY_RUN=true`).

## Как это работает

1. Запрос `POST /webhooks/deal-analyze` передаёт `{ dealId, messages }`.
2. Телефоны РФ и email в тексте сообщений маскируются до обращения к LLM.
3. Обезличенный диалог отправляется в OpenAI-совместимый эндпоинт (`http://localhost:20128/v1/chat/completions`, модель `ui-worker`, `temperature: 0`).
4. Ответ очищается и валидируется по схеме `{ budget: number | null, summary: string, nextStep: string }`.
5. При `DRY_RUN=true` возвращается результат без изменения сделки; при `DRY_RUN=false` обновляется комментарий сделки через `crm.deal.update.json`.

## Стек

Node.js, TypeScript, Express, Zod, dotenv, OpenAI-compatible API (OmniRoute), REST API Битрикс24.

## Быстрый запуск локально

1. Установить зависимости: `npm install`.
2. Скопировать `.env.example` в `.env` и заполнить `OMNIROUTE_API_KEY`, `BITRIX24_WEBHOOK_URL` и `DRY_RUN=true`.
3. Запустить локальный шлюз OmniRoute на `http://localhost:20128`.
4. Собрать и запустить сервис одной командой: `npm start`.

## Пример запроса и результата

bash node -e 'fetch("http://localhost:3000/webhooks/deal-analyze",{method:"POST",headers:{"Content-Type":"application/json; charset=utf-8"},body:JSON.stringify({dealId:"6",messages:["Добрый день! Нужна интеграция сайта на Next.js с Битрикс24.","Бюджет 45000 рублей, мой номер +7 (999) 123-45-67, почта client@example.ru.","Договорились подготовить ТЗ до пятницы."]})}).then(async r=>console.log(r.status,await r.text()))'

Пример ответа в режиме DRY_RUN=true:
json { "dealId": "6", "dryRun": true, "analysis": { "budget": 45000, "summary": "Клиенту нужна интеграция сайта на Next.js с Битрикс24.", "nextStep": "Подготовить ТЗ до пятницы" } }

## Видео-демо

https://github.com/user-attachments/assets/0a198d9f-52b4-456f-82fa-cb0606fa6d6c

> **Примечание по продакшену:**
> в локальном демо используется OpenAI-совместимый шлюз (OmniRoute с алиасом модели `ui-worker`). Поскольку клиент общается по стандартному контракту `/v1/chat/completions`, в боевом проекте в РФ достаточно заменить базовый URL, ключ и имя модели на Yandex AI Studio (YandexGPT / Alice AI), GigaChat API или корпоративный vLLM в контуре заказчика.
