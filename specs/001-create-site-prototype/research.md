# Исследование: Vite + SCSS для статического frontend-прототипа

**Дата**: 2026-12-01. **Статус**: фаза 0 завершена, нерешённых технических вопросов нет.
Исследование не является установкой пакетов, реализацией приложения или проверкой сборки.

По прямому требованию workflow `/speckit.plan` работали два read-only исследовательских
агента: один проверял Vite/MPA/пути, второй Sass/навигацию/проверки. Агентам запрещались
изменения файлов и установка инструментов. Ниже сведены выводы и решения проектирования.

## R1. Версии и состав зависимостей

**Decision:** только `vite@8.4.0` и `sass@1.108.2` как прямые `devDependencies`.
В браузере — vanilla HTML и JavaScript ES-модулями без библиотек.
Установку выполнить позднее; точные версии и транзитивный граф сохранить в lockfile.

**Rationale:** это прямой выбор пользователя и достаточный инструментарий для пяти страниц.
Проверены npm metadata выбранных версий и установленное окружение:

| Инструмент | Версия | Заявленное ограничение Node | Совместимость с локальным Node 24.12.0 |
| --- | --- | --- | --- |
| Vite | 8.4.0 | `^20.19.0 || >=22.12.0` | Да |
| Sass | 1.108.2 | `>=20.19.0` | Да |
| npm | 11.6.2 | `^20.17.0 || >=22.9.0` | Да; npm доступен локально |

Это проверка заявленных требований, не доказательство успешной установки или сборки.
Для проекта выбирается Node 24, минимум 24.12.0. Vite и Sass имеют лицензию MIT;
лицензии фактически установленного транзитивного графа будут видны после установки.
Две прямые зависимости не означают, что npm загрузит всего два пакета.

**Alternatives considered:** `sass-embedded` рекомендован Vite ради скорости, но
для пяти страниц преимущества не обосновывают дополнительный embedded-компилятор.
Обычный CSS нарушил бы выбор SCSS пользователем. React/Vue, Tailwind/Bootstrap,
шаблонные плагины и серверные фреймворки не нужны.

**Sources:** [Vite metadata](https://registry.npmjs.org/vite/8.4.0),
[Sass metadata](https://registry.npmjs.org/sass/1.108.2),
[npm metadata](https://registry.npmjs.org/npm/11.6.2),
[препроцессоры Vite](https://vite.dev/guide/features.html#css-pre-processors).

## R2. Многостраничная сборка

**Decision:** пять HTML-входов в одном Vite-проекте, верхнеуровневый `input`,
`appType: 'mpa'`, `base: './'`, `publicDir: false`.
Маршруты: `index.html`, `news/index.html`, `news/kyrgyzstan-courses/index.html`,
`about/index.html`, `sveden/index.html`.

**Rationale:** Vite 8.4 поддерживает общий `input`, используемый по умолчанию для build
и связанных механизмов. Имя HTML-файла определяет выходной путь. MPA не подменяет
неизвестный адрес SPA-главной. Отдельный роутер не требуется.
Отключённый publicDir не позволяет случайно копировать в сборку неподготовленные файлы;
ресурсы включаются через обработку Vite из `src/assets`.

**Alternatives considered:** `build.rolldownOptions.input` остаётся возможным,
но повторять одни и те же входы не нужно. `build.rollupOptions` объявлен deprecated.
SPA скрыла бы требование отдельных документов и добавила маршрутизацию.
Отдельный frontend-пакет и монорепозиторий не оправданы.

**Sources:** [input](https://vite.dev/config/shared-options.html#input),
[appType](https://vite.dev/config/shared-options.html#apptype),
[MPA](https://vite.dev/guide/build.html#multi-page-app),
[build options](https://vite.dev/config/build-options.html#build-rolldownoptions).

## R3. Пути и способ демонстрации

**Decision:** внутренние ссылки между документами относительные и явно включают
`index.html`; глубина учитывается для каждой страницы. Для основного содержания
нет CDN, внешних шрифтов, embeds и runtime-загрузки со старого сайта.
Собранный `dist` открывается через локальный HTTP, штатно `vite preview`.

**Rationale:** `base: './'` корректирует генерируемые URL ресурсов, но не исправляет
произвольные `<a href>`. Это проверяется отдельно на самой глубокой странице.
Относительный base полезен и для последующего размещения в подпапке, но не снимает
браузерные ограничения ES-модулей для `file://`.
Preview привязан к `127.0.0.1`; установка зависимостей заранее может требовать интернет.
Просмотр пяти страниц после установки и сборки его не требует, внешние PDF и оригиналы — требуют.

**Alternatives considered:** двойной щелчок по HTML не обещается; фиксированный корневой
путь, публичный хостинг, service worker и PWA не нужны для текущего показа.
Vite preview не является production-сервером.

**Sources:** [relative base](https://vite.dev/guide/build.html#relative-base),
[HTML](https://vite.dev/guide/features.html#html),
[assets](https://vite.dev/guide/assets.html),
[локальный показ сборки](https://vite.dev/guide/static-deploy.html#testing-the-app-locally),
[ES-модули и сервер](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules/Modules_on_the_web#server_configuration).

## R4. Содержание и общие блоки

**Decision:** основной текст, навигация, шапка и подвал находятся непосредственно
в пяти HTML. Общие стили и поведение вынесены в SCSS/JS. Публичный контентный эталон
`src/content/manifest.json` служит проверкам метаданных и происхождения, а не
обязательной клиентской загрузке содержания.

**Rationale:** пять документов проще проверить, чем вводить собственный генератор.
Проверки сравнивают повторяемые названия, даты и разрешённые ссылки с эталоном.
Обязательные сведения и навигация не исчезают при сбое JavaScript.

**Alternatives considered:** Node-генератор или локальный `transformIndexHtml`
могли бы сократить дублирование, но добавляют отдельный цикл генерации/обновления.
Клиентская вставка header/footer через fetch/innerHTML нарушает отказоустойчивость
основной навигации и не выбирается.

**Source:** [transformIndexHtml](https://vite.dev/guide/api-plugin.html#transformindexhtml).

## R5. Организация SCSS

**Decision:** `main.scss` подключается непосредственно из HTML; используются `@use`
и при необходимости `@forward`. Модули: токены, база, раскладка, навигация, новости,
документы. Vite компилирует SCSS через современный Sass API по умолчанию.

**Rationale:** CSS доступен независимо от JS. Токены без генерируемых правил не
дублируют стили. `@use` включает модуль однократно в пределах одной компиляции,
но не является гарантией отсутствия повторов между независимыми HTML-входами.
В Sass URL используются `/` и точный регистр имён, включая работу на Windows.

**Alternatives considered:** Sass `@import`, legacy `render`/`renderSync`, отдельный
loader/watcher, дополнительный CSS-framework и глобальное внедрение CSS через
`additionalData` не нужны. Значение `api` из старых примеров Vite не переносится вслепую.

**Sources:** [Sass @use](https://sass-lang.com/documentation/at-rules/use/),
[@forward](https://sass-lang.com/documentation/at-rules/forward/),
[modern API](https://sass-lang.com/documentation/breaking-changes/legacy-js-api/),
[Vite preprocessorOptions](https://vite.dev/config/shared-options.html#css-preprocessoroptions).

## R6. Доступная мобильная навигация

**Decision:** немодальное раскрытие обычной навигации: нативная кнопка «Меню»,
`aria-expanded`, `aria-controls`, `<nav>` и ссылки. Без `role="menu"` и `menuitem`.
После успешной инициализации JS на узком экране допускается закрытое меню;
без JS ссылки остаются видимыми. На телефоне — максимум два нажатия и один переход.

**Rationale:** это принятое пользователем уточнение и стандартный disclosure-паттерн,
без лишней модальной панели. Enter/Space активируют кнопку, Tab проходит по ссылкам,
Escape закрывает раскрытие и возвращает фокус кнопке. Закрытые ссылки не фокусируются.
Смена ширины не оставляет фокус на скрытом элементе.

**Alternatives considered:** всегда открытая навигация используется как fallback;
dialog, сложный ARIA menu и библиотека компонентов избыточны.

**Source:** [WAI-ARIA disclosure navigation](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/).

## R7. Минимальный инструментарий проверок

**Decision:** Node built-ins для валидации контента и ограниченных файловых проверок;
браузерный ручной проход для реального поведения, семантики и доступности.
Playwright/axe не включаются в исходный набор и могут предлагаться только отдельно.

**Rationale:** Node 24.12.0 содержит стабильный `node:test`. Проверки строк HTML
не подтверждают DOM, layout, доступное имя, видимость и порядок фокуса.
Положительный код завершения без выполненных тестов не считается успехом.
Универсальный HTML-парсер самостоятельно не разрабатывается; сложные проверки — в браузере.

**Alternatives considered:** Playwright улучшил бы повторяемость браузерных тестов,
но требует пакетов и браузерных бинарников; axe выявляет лишь часть ошибок доступности.
Успешная сборка не заменяет ручную матрицу.

**Sources:** [node:test 24.12.0](https://nodejs.org/download/release/v24.12.0/docs/api/test.html),
[ограничения автоматической проверки доступности](https://playwright.dev/docs/accessibility-testing).

## R8. Матрица демонстрации и ограничения проверки

**Decision:** все пять страниц проверять в собранном виде на 360/1440 CSS px,
с клавиатурой, при увеличении текста до 200%, с отключёнными интернетом и JS
в отдельных сценариях. Учитывать `prefers-reduced-motion`; декоративная анимация не нужна.
Для каждого результата фиксировать браузер/версию, страницу, режим и фактический итог.

**Rationale:** обычный zoom страницы и увеличение только текста — разные проверки.
Для text-only zoom использовать Firefox, если доступен; отсутствие такой проверки
фиксировать как пробел, а не заменять её утверждением об успешном прохождении.
Контраст измеряется по реальным состояниям интерфейса; порог проекта — 4,5:1
даже там, где стандарт допускает исключение для крупного текста.

**Alternatives considered:** эмуляция ширины не выдаётся за тест реального телефона;
полный аудит нормативного соответствия не включён в прототип.

**Sources:** [resize text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html),
[keyboard](https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html),
[contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html),
[DevTools contrast](https://developer.chrome.com/docs/devtools/accessibility/contrast),
[reduced motion](https://drafts.csswg.org/mediaqueries-5/#prefers-reduced-motion).

## Итог и риски

Все исследовательские вопросы закрыты. Основные риски: дублирование HTML, относительные
ссылки вложенной статьи, расхождение состояния меню/фокуса, недоступность старого сайта
и неполная ручная браузерная матрица. Меры контроля включены в контракт и quickstart.
Необходимость согласовать будущие результаты с пользователем не подменяется этим выводом.
