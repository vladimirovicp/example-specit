# Модель статического содержания и переноса

**Дата:** 2026-12-24. **Статус:** модель принятого к реализации плана. Это файловая модель, не схема БД, CMS или runtime API. Фактический новый реестр ещё не создан; первый пилот использует только переходную базу 001.

## Общий контейнер

`src/content/site/registry.json`: `schemaVersion`, `snapshot`, коллекции `sections`, `materials`, `addresses`, `captures`, `assets`, `archives`, `archivePages`, `archiveEntries`, `uses`, `issues`, `batches` и объект `discovery`.

ID — непустые стабильные уникальные строки в своей коллекции; ссылки только на существующие ID. Даты — проверяемые ISO date/timestamp, дата публикации отдельно от чтения/проверки. `null` допустим только там, где он явно обозначает ещё неизвестное значение; не подставлять текущую дату или вымышленную величину. Метаданные/лог не содержат cookies, авторизационных заголовков, секретов и полных персональных данных источников.

### Snapshot

| Поле | Смысл / ограничения |
| --- | --- |
| `id`, `mode` | ID среза; `preview` или `release`, не подтверждение готовности само по себе |
| `cutoffAt`, `cutoffApprovalRef` | Согласованный предел среза и основание; в незавершённом preview допустим null, в release обязательны |
| `sourceOrigins` | Основной источник `https://www.microbe.ru`; расширение только по согласованию |
| `discoveryState` | `open`, `closed`, `blocked`; closed требует доказательств, не только флага |
| `specVersionRef`, `reviewedAt` | Связь с принятыми требованиями/проверкой данного состава |
| `claim` | `incomplete`, `complete-with-approved-exclusions`, `complete`; вычисляется проверкой, не выбирается ради прохождения build |

### Section

`id`, `title`, `parentId|null`, `order`, `kind` (`direction`, `section`, `service`), `landingMaterialId|null`, `sourceAddressIds`, `childrenOrder`, `structureState` (`observed`, `reviewed`), `issueIds`.

Дерево родителей без циклов; четыре исходных направления обязательны. Связи на один материал из нескольких разделов допустимы через uses, но не создают противоречивых родителей самой рубрики. `service` не разрешает фиктивную форму. Все исходные рубрики из scope/дальнейшего discovery должны быть учтены или иметь явное решение, не исчезнуть из реестра.

### Material

`id`, `kind` (`home`, `section`, `article`, `archive`, `reference`), `title`, `sectionId`, `targetPath`, `bodyPath|null`, `publishedAt|null`, `sourceOrder|null`, `primaryAddressId`, `sourceAddressIds`, `captureIds`, `assetIds`, `revisionLabel|null`, `contentState`, `contentExtent`, `processingNotes`, `reviewedAt|null`, `reviewEvidenceRefs`, `issueIds`.

- Состояния `contentState`: `metadata-only` → `draft` → `reviewed`; `blocked` при проблеме. `reviewed` означает полное сверенное содержание или точно обозначенную промежуточную неполноту, но полнота отдельно задаётся `contentExtent: full|excerpt`.
- Только `reviewed + full` допускается как перенесённый полный материал; прежние фрагменты не повышают статус после импорта автоматически.
- `bodyPath` — проверенный UTF-8-фрагмент внутри `src/content/site/bodies/`, не исходный HTML, не ссылка во внешнюю сеть. Обязателен для материала с собственным содержанием.
- `targetPath` — относительный конечный HTML-путь с `index.html`, без начального `/`, `..`, query, backslash, запрещённых Windows-имён/коллизий регистра. Один основной target на материал; зафиксированные пять прежних путей не переименовываются.
- События/редакции не объединяются по одному title; неподтверждённое тождество — issue, не alias.
- `processingNotes` описывает преобразование структуры/кодировки, сокращения и пределы проверки без секретов; `reviewEvidenceRefs` связывает полную сверку с протоколом, а не только датой.

### Address

`id`, `originalUrl`, `discoveredOnCaptureIds`, `relation` (`primary`, `alias`, `list`, `file`, `external`, `service`, `unresolved`), `materialId|null`, `assetId|null`, `classificationState`, `inclusion` (`included`, `external-reference`, `excluded-approved`, `undecided`), `decisionRef|null`, `aliasEvidence|null`, `fragmentMap`, `issueIds`.

`originalUrl` сохраняет исходные параметры/путь/регистр/слеши. Дедупликация сетевой очереди может убирать фрагмент, но исходная ссылка/её якорь не теряются. Любая дальнейшая нормализация подтверждается отдельно. Alias требует цели и доказательств по содержанию/редакции/вложениям; регулярное удаление `/main/` не является доказательством. `fragmentMap` связывает исходные ID с реальными ID целевой страницы; неизвестный якорь блокирует готовую ссылку.

### Capture

`id`, `addressId`, `batchId`, `requestedUrl`, `finalUrl`, `retrievedAt`, `httpStatus`, `contentType`, `declaredCharset|null`, `representation` (`http-decoded-bytes`, `browser-decoded-utf8`, `redacted`), `localEvidencePath`, `evidenceSize`, `evidenceSha256`, `readMethod`, `verificationScope`, `transportState`, `decodeState`, `issueIds`.

Путь свидетельства — внутри одобренного `.migration/`, вне Vite root и dist. SHA-256 здесь только проверка целостности имеющихся данных; он не доказывает актуальность/права/научную истинность. Для `browser-decoded-utf8` нельзя заявлять равенство исходным байтам cp1251; для `redacted` явно описывается исключённая часть без её содержимого. Отсутствие свидетельства фиксируется, не исправляется скрытым fetch.

### Asset

`id`, `kind` (`document`, `image`, `package`, `media`), `title`, `format`, `sourceAddressIds`, `captureId|null`, `revisionLabel|null`, `rightsState` (`pending`, `allowed`, `blocked`), `transferState` (`not-requested`, `captured`, `verified`, `blocked`), `approvedPath|null`, `byteSize|null`, `sha256|null`, `documentTargetPath|null`, `alt|null`, `decorative`, `uses`, `issueIds`.

- Локальный документ: verified/allowed, сохранённый оригинал в assets, точные размер/хэш и безопасный `files/<assetId>/<safeName>`; копирование без правки бинарных байтов. Разные редакции раздельны, даже если одна ссылка называется «новой».
- Изображение: проверенные допустимые байты, утверждённые alt/decorative, локальный источник. Фактический собранный URL выясняется из результата Vite и сверяется по использованию/содержимому, не предсказывается по hash-имени.
- SVG, пакеты, медиа и неизвестные типы требуют отдельного решения безопасности/прав; автоматическое исполнение и загрузка не допускаются. Музыкальные записи не получаются из внешних защищённых источников.
- Публичная ссылка/HEAD200 не переводит `transferState` в captured/verified; документ нельзя считать перенесённым до получения и проверки.

### Archive, ArchivePage и ArchiveEntry

`Archive`: `id`, `title`, `kind` (`news`, `updates`, `other`), `sectionId`, `rootAddressIds`, `pageIds`, `orderingRule`, `boundaryState` (`open`, `reviewed`, `blocked`), `boundaryEvidenceRefs`, `issueIds`. Все `archiveId` в страницах/записях ссылаются на эту коллекцию; закрытие всех архивов вычисляется по их подтверждённым границам.

`ArchivePage`: `id`, `archiveId`, `materialId`, `addressIds`, `position`, `entryIds`, `paginationAddressIds`, `captureIds`, `reviewState`, `terminalEvidence|null`.

`ArchiveEntry`: `id`, `archiveId`, `pageId`, `entryKind` (`publication`, `update-event`), `sourceLabel`, `publishedAt`, `sourceOrder`, `sourceAddressIds`, `targetMaterialId|null`, `reviewState`, `issueIds`.

Одинаковые даты сохраняют подтверждённый sourceOrder. Повтор корня списка/page1 может быть адресным вариантом ArchivePage, но разные события обновлений не схлопываются по общей цели. `terminalEvidence` ссылается на проверенные снимки/связи и описание закрытой границы; отсутствие новых ссылок при прерванном чтении или номер 11 недостаточны. Циклы и повторные страницы учитываются раздельно от содержательных записей.

Возврат с материала определяется по всем ArchiveEntry, ссылающимся на него: статический блок содержит точную страницу списка, а при нескольких — явно подписанные ссылки на каждую соответствующую страницу. Общий корень архива не заменяет конкретную страницу; история браузера, referrer и JS не являются единственным способом возврата.

### Use

`id`, `materialId`, `targetId`, `targetKind` (`material`, `asset`, `external`), `sourceCaptureId`, `originalHref`, `originalFragment|null`, `targetFragment|null`, `label`, `contentId`, `state` (`observed`, `resolved`, `verified`, `blocked`).

Связывает конкретное использование с источником/целью и позволяет проверять много ссылок на один материал, подписи документов и изображения. `contentId` уникален на целевой странице. У внешней ссылки нет ложного признака локально перенесённого объекта. Разрешённые анонимные source-метаданные не заменяют проверки actual target/fragment.

### Issue

`id`, `objectKind`, `objectId`, `reason`, `state` (`open`, `resolved`, `excluded-approved`), `decisionOwnerRole`, `decisionRef|null`, `scopeImpact`, `evidenceRefs`, `resolvedAt|null`.

Открытая включённая проблема блокирует release. Исключение требует явного согласования с причиной/влиянием, не скрывает пропуск в «100%» без указания ограниченного состава. Решение не удаляет исходную запись; разрешение/исключение добавляется с историей.

### Batch

`id`, `approvalRef`, `approvedAt`, `sourceOrigins`, `seedAddressIds`, `allowedKinds`, `maxRequests`, `maxBodyBytes`, `minIntervalMs`, `allowRedirects`, `state` (`planned`, `approved`, `running`, `completed`, `stopped`), `attemptIds`, `stopReason|null`, `reportPath`.

Каждый новый запуск требует собственного решения, в том числе после stopped. Одобрение HTML не распространяется на PDF/изображения. Учитываются все разрешённые обращения, включая неудачные попытки/редиректы, и прочитанные байты при чтении, не после. Наличие записи approved не заменяет видимое согласие пользователя по указанной порции.

`attemptIds` ссылаются на записи локального протокола данной порции в `.migration/`, а не на несуществующую коллекцию реестра. Публичный отчёт содержит обезличенные счётчики/результаты; протокол не включается в dist.

### Discovery и расчёт полноты

`seedAddressIds`, `visitedCaptureIds`, `frontierAddressIds`, `classifiedAddressIds`, `closedArchiveIds`, `boundaryEvidenceRefs`, `pendingIssueIds` и связь извлечённых ссылок с каждым capture.

Проверка пересчитывает очереди/счётчики по коллекциям, а не доверяет записанному `100%`. Нельзя выкинуть адрес из frontier, не классифицировав его: все ссылки из разрешённых seed-источников и последующих снимков должны иметь запись/решение. Исходные меню/карта и обязательные пять маршрутов проверяются отдельно, чтобы пустой реестр не прошёл как «полный».

## Проверки состояний

1. `discovered` не означает fetched; fetched не означает reviewed; reviewed metadata не означает полный material или локальный файл.
2. Preview публикует только проверенный безопасный состав, сохраняет пометки частичности и не делает видимость меню доказательством переноса. Блокированные пункты не становятся фиктивными страницами.
3. Release требует непустого исходного состава, cutoff/согласования, закрытого discovery и всех архивов, полного проверенного содержания/локальных разрешённых файлов, нулевых открытых включённых issues/frontier и успешных проверок связей/артефактов.
4. Отчёт раздельно показывает адреса, основные материалы, события, архивные страницы, файлы и исключения. Дубликаты/источники не меняют знаменатель в обход реестра.
5. Неизвестный полный объём/потерянный снимок/неустановленная редакция — явная проблема или gate, не подставляемое число и не автоматическое согласие на повторную загрузку.
