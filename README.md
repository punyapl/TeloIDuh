# Тело и дух — сайт клиники

Фронтенд сайта клиники превентивной медицины «Тело и дух» ([teloiduh.ru](https://teloiduh.ru)).
SPA на React: новости, акции, специалисты, вакансии и документы приходят из Strapi, формы отправляются через EmailJS.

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

# Секрет для предпросмотра черновиков из Strapi
previewSecret=
```

- Значения подставляются в бандл **во время сборки**. После изменения `.env` нужно перезапустить dev-сервер или пересобрать проект.
- Всё перечисленное видно в браузере. Приватные ключи и токены сюда класть нельзя.
- Системные переменные окружения не читаются: только `.env` или флаги `--env`, например `npm run build:prod -- --env strapiURL=https://api.example.com`.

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

**Из Strapi** (бэкенд в этот репозиторий не входит). Запросы лежат в `src/entities/*/api/`:

| Данные | Эндпоинт |
|---|---|
| Новости | `/api/news-articles` |
| Акции | `/api/promotions` |
| Специалисты | `/api/specialists` |
| Вакансии | `/api/vacancies` |
| Документы | `/api/document-groups` |

Strapi должен разрешать публичное чтение этих коллекций и CORS с домена сайта.

**Из кода** (`src/shared/const/`): услуги (`mockServices.ts`), направления (`mockDirections.ts`), FAQ, полезные материалы, контролирующие организации.

**Захардкожено:**

- ID Яндекс Метрики: `shared/lib/analytics/yandexMetrika.ts`
- Координаты клиники на карте: `widgets/Map/ui/Map.tsx`
- Ссылки на PDF с политиками (`api.teloiduh.ru/uploads/...`): формы, cookie-баннер, футер
- SEO-теги и разметка Schema.org: `public/index.html`

### Предпросмотр черновиков

```
/preview?secret=<previewSecret>&path=/news/<slug>&status=draft
```

Режим сохраняется в `sessionStorage` до закрытия вкладки.

### Cookie и аналитика

Метрика загружается только после согласия на аналитические cookie (`features/CookieBanner`). Выбор хранится в `localStorage`. При существенном изменении cookie-политики нужно поднять `CONSENT_VERSION`.

## Запуск на сервере

Результат сборки статический, Node.js на сервере для раздачи не нужен.

```bash
npm ci --legacy-peer-deps
npm run build:prod
# часть файлов из public/ сборка пока не копирует
cp public/{sitemap.xml,og-image.png,favicon.ico,apple-touch-icon.png,placeholder.png,yandex_a5eb99e5fc7b60f4.html} build/
```

Содержимое `build/` нужно выложить в корень сайта. Пример конфига nginx:

```nginx
server {
    listen 80;
    server_name teloiduh.ru;
    root /var/www/teloiduh;
    index index.html;

    # SPA: все неизвестные пути отдаём в index.html
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

HTTPS настраивается отдельно, например через certbot. Сайт рассчитан на корень домена (`publicPath: '/'`).

## Известные проблемы

- `build/` не получает `sitemap.xml`, `og-image.png`, `placeholder.png` и другие файлы из `public/`. Решение: добавить их в `CopyPlugin` (`config/build/buildPlugins.ts`).
- Там же указан `public/Политика конфиденциальности.pdf`, которого нет в репозитории.
- `lint:ts` не запускается: ESLint 9 не читает `.eslintrc.json` без миграции на flat config.
- `lint:css` не запускается: `stylelint` и его конфиги не установлены в зависимостях проекта.
- В dev-режиме Bundle Analyzer пишет в консоль `Error parsing bundle asset`.
