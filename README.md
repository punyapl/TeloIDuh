# Тело и дух — сайт клиники

Фронтенд сайта клиники превентивной медицины «Тело и дух» ([teloiduh.ru](https://teloiduh.ru)).
SPA на React: новости, акции, вакансии и документы приходят из Strapi, услуги и специалисты — из серверного прокси МИС, формы отправляются через EmailJS.

## Стек

- React 19, TypeScript, React Router 7
- Webpack 5 (собственный конфиг)
- Tailwind CSS 4, SCSS и CSS Modules
- react-hook-form, motion, Embla Carousel
- Яндекс Карты (`ymap3-components`), Яндекс Метрика

## Быстрый старт

Нужны Node.js 20+ (проверено на 22) и npm.

```bash
git clone https://github.com/punyapl/TeloIDuh.git
cd TeloIDuh
npm ci --legacy-peer-deps
# создать .env в корне (см. ниже)
npm start
```

Сайт откроется на <http://localhost:3000>.

Флаг `--legacy-peer-deps` обязателен: без него установка падает из-за конфликта peer-зависимостей (`react-text-mask`).

### Локальная разработка с МИС

По умолчанию запросы фронта к врачам, услугам и записи идут на относительный `/api`. В dev-режиме webpack-dev-server проксирует их на backend, по умолчанию — на `http://localhost:3001`. Backend по умолчанию тоже слушает порт 3000, поэтому для совместного запуска укажите ему другой порт. Для production-сборки публичный адрес API задаётся переменной `apiUrl`.

```bash
cd backend
npm ci
# заполнить backend/.env по backend/.env.example; PORT=3001
npm start

# в корне TeloIDuh
npm start
```

Если backend работает по другому адресу, задайте `DEV_API_PROXY_TARGET` в `.env` фронта или в окружении процесса, из которого запускается `npm start`. Переменная нужна только webpack-dev-server и не попадает в клиентский бандл.

## Переменные окружения

Файл `.env` в корне проекта (в git не попадает):

```env
# Адрес Strapi, без "/" в конце. Обязателен
strapiURL=https://api.example.com

# Ключ JavaScript API Яндекс Карт
ymapKey=

# EmailJS: формы заявки и отклика на вакансию
emailJSServiceId=
emailJSRequestTemplateId=
emailJSVacancyTemplateId=
emailJSPublicKey=

# Публичный адрес backend. По умолчанию /api — это dev-прокси ниже.
# Для production-сборки можно указать, например, https://proxy.example.com/api
apiUrl=https://proxy.example.com/api

# Только для dev-сервера: адрес backend для относительного /api
DEV_API_PROXY_TARGET=http://localhost:3001
```

- Значения Strapi, карт, EmailJS и публичный адрес API подставляются в бандл **во время сборки**. После изменения `.env` нужно перезапустить dev-сервер или пересобрать проект.
- Всё, что подставляется в бандл, видно в браузере. Приватные ключи и токены сюда класть нельзя.
- `apiUrl` можно передать и флагом сборки: `npm run build:prod -- --env apiUrl=https://proxy.teloiduh.ru/api`. Секрет предпросмотра в frontend не задаётся: его проверяет backend.
- `DEV_API_PROXY_TARGET` читается только конфигом dev-сервера и не подставляется в бандл. Помимо `.env`, для неё читается одноимённая системная переменная окружения.
- Остальные системные переменные окружения не читаются: только `.env` или флаги `--env`, например `npm run build:prod -- --env strapiURL=https://api.example.com`.

Переменные шаблонов EmailJS:

| Форма | Поля |
|---|---|
| Заявка | `name`, `phone`, `message` |
| Отклик на вакансию | `vacancy`, `fullname`, `phone`, `message` |

## Команды

| Команда | Что делает |
|---|---|
| `npm start` | dev-сервер с hot reload на порту 3000 |
| `npm run build:prod` | production-сборка в `build/` |
| `npm run build:dev` | development-сборка в `build/` |
| `npm run lint:ts` / `lint:ts:fix` | ESLint (сейчас не работает, см. «Известные проблемы») |
| `npm run lint:css` / `lint:css:fix` | Stylelint (сейчас не работает) |

## Архитектура

Проект построен по [Feature-Sliced Design](https://feature-sliced.design). Слои, сверху вниз:

```
app → pages → widgets → features → entities → shared
```

Слой импортирует только из слоёв ниже. Импорты идут через алиас `@/` (это `src/`).

```
config/build/          конфиг Webpack: loaders, plugins, resolvers, devServer
webpack.config.ts      точка входа сборки, чтение .env
public/                index.html (SEO, Schema.org), robots.txt, sitemap.xml, иконки
src/
├── index.tsx          точка входа приложения
├── app/               App, роутер, глобальные стили и типы
├── pages/             страницы, по папке на маршрут
├── widgets/           крупные блоки: Header, Footer, Map, карточки, квизы
│   └── PageSections/  секции страниц: Hero, FAQ, списки, карусели
├── features/          RequestForm, VacancyForm, CookieBanner, accessibility
├── entities/          News, Promotion, Specialist, Vacancy, Document и др.:
│                      типы, API-запросы, отображение контента
└── shared/
    ├── ui/            базовые компоненты: Button, Modal, TextInput и др.
    ├── api/, lib/     запросы и утилиты
    ├── hooks/         useDevice, useModal, useScrollToSection
    ├── const/         маршруты и статический контент
    └── assets/        картинки, видео, иконки (шрифты в shared/styles/)
```

### Маршруты

Пути заданы в `src/shared/const/router.ts`, привязка к страницам в `src/app/providers/router/config/routeConfig.tsx`.

| Путь | Страница |
|---|---|
| `/` | главная |
| `/services` | услуги |
| `/specialists` | специалисты |
| `/specialists/:id` | врач по id МИС; старый `/specialists/:slug` перенаправляется сюда |
| `/promo`, `/promo/:slug` | акции |
| `/news`, `/news/:slug` | новости |
| `/vacancies`, `/vacancy/:slug` | вакансии |
| `/useful` | полезные материалы |
| `/useful/heart-health-calculator` | калькулятор здоровья сердца |
| `/useful/stop-bang-quiz` | опросник STOP-BANG |
| `/useful/depression-scale` | шкала депрессии |
| `/documents` | документы |
| `/contacts` | контакты |
| `/control-organizations` | контролирующие организации |
| `/preview` | вход в режим предпросмотра |

Чтобы добавить страницу: создать её в `pages/`, добавить значение в `AppRoutes` и путь в `router.ts`, подключить в `routeConfig.tsx`, при необходимости дописать в `sitemap.xml`.

### Откуда берётся контент

**Из backend** — публичный адрес API задаётся `apiUrl`, по умолчанию относительный `/api`. Клиент и DTO лежат в `src/shared/api/`. Прокси находится в `backend/`:

| Данные | Эндпоинт прокси | Источник |
|---|---|---|
| Услуги | `/api/getCachedServices` | часовой JSON-кеш услуг МИС |
| Группы и подгруппы услуг | `/api/getGroupsStructure` | структура того же кеша |
| Врачи | `/api/specialists`, `/api/specialists/:id` | слияние МИС и Strapi по `misId` |
| Предпросмотр черновиков | `/api/preview/session`, `/api/preview/...` | backend читает Strapi серверным токеном |

Список врачей приходит в едином DTO прокси. Врач без карточки Strapi отдаётся с `incomplete: true`; врач без записи в МИС не отдаётся. Черновики Strapi в публичный список прокси не попадают.

**Из Strapi** (CMS в этот репозиторий не входит). Запросы лежат в `src/entities/*/api/`:

| Данные | Эндпоинт |
|---|---|
| Новости | `/api/news-articles` |
| Акции | `/api/promotions` |
| Вакансии | `/api/vacancies` |
| Документы | `/api/document-groups` |

Strapi должен разрешать публичное чтение опубликованных новостей, акций, вакансий и документов, а также CORS с домена сайта. Специалисты и медиатека Strapi публично не читаются: каталог врачей и черновики для предпросмотра отдаёт backend.

**Из кода** (`src/shared/const/`): направления (`mockDirections.ts`), короткие описания групп услуг (`serviceGroupDescriptions.ts`, по id группы; без записи описание не показывается), FAQ, полезные материалы, контролирующие организации.

**Захардкожено:**

- ID Яндекс Метрики: `shared/lib/analytics/yandexMetrika.ts`
- Координаты клиники на карте: `widgets/Map/ui/Map.tsx`
- Ссылки на PDF с политиками (`api.teloiduh.ru/uploads/...`): формы, cookie-баннер, футер
- SEO-теги и разметка Schema.org: `public/index.html`

### Предпросмотр черновиков

```
/preview?secret=<preview-secret>&path=/specialists/<misId>&status=draft
```

Frontend проверяет секрет через `GET` backend `/api/preview/session`, после чего хранит его только в `sessionStorage` до закрытия вкладки. Черновики специалистов, новостей, акций и вакансий загружаются через `/api/preview/...` с заголовком `X-Preview-Secret`; браузер не обращается к Strapi за `status=draft`, а `PREVIEW_SECRET` не встраивается в бандл. Публичный каталог и остальные страницы врачей работают через backend.

### Cookie и аналитика

Метрика загружается только после согласия на аналитические cookie (`features/CookieBanner`). Выбор хранится в `localStorage`. При существенном изменении cookie-политики нужно поднять `CONSENT_VERSION`.

## Запуск на сервере

Фронтенд после сборки статический и может находиться на хостинге. Backend и Strapi размещаются на VPS. Браузер обращается к backend напрямую по отдельному HTTPS-домену, например `https://proxy.teloiduh.ru/api`; этот публичный адрес передаётся при сборке:

```bash
npm ci --legacy-peer-deps
npm run build:prod -- --env apiUrl=https://proxy.teloiduh.ru/api
# часть файлов из public/ сборка пока не копирует
cp public/{og-image.png,favicon.ico,apple-touch-icon.png,placeholder.png,yandex_a5eb99e5fc7b60f4.html} build/
```

Адрес API не является секретом. В `ORIGIN_WHITELIST` backend должен входить фактический origin сайта, например `https://teloiduh.ru`; при использовании `www` — также и он. Содержимое `build/` выкладывается на хостинг frontend.

На VPS для `proxy.teloiduh.ru` нужен nginx, который проксирует только `/api/` на backend, слушающий локальный порт. Порт backend нельзя открывать наружу:

```nginx
server {
    listen 80;
    server_name proxy.teloiduh.ru;

    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / { return 404; }
}
```

После выпуска сертификата `certbot --nginx -d proxy.teloiduh.ru` включает HTTPS. Backend доверяет `X-Forwarded-For` только от loopback-прокси, поэтому nginx должен перезаписывать этот заголовок адресом клиента, как в примере. Адрес и токен МИС, а также серверный токен Strapi остаются только в окружении backend.

Адрес backend МИС и его токен не попадают во фронтенд. `ORIGIN_WHITELIST` backend должен содержать origin сайта. Страницы врачей в `public/sitemap.xml` перечислены по id МИС из текущего справочника; при изменении состава врачей sitemap нужно обновить.

## Известные проблемы

- `build/` не получает `og-image.png`, `placeholder.png` и другие файлы из `public/` (кроме `robots.txt` и `sitemap.xml`). Решение: добавить их в `CopyPlugin` (`config/build/buildPlugins.ts`).
- Там же указан `public/Политика конфиденциальности.pdf`, которого нет в репозитории.
- В dev-режиме Bundle Analyzer пишет в консоль `Error parsing bundle asset`.
