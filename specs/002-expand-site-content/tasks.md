# Tasks: Все разделы и публичное содержание прототипа

**Input:** [принятая спецификация](spec.md), [план](plan.md), [модель](data-model.md), [контракты](contracts/frontend-contract.md), [решения](research.md).
**Основание:** 2026-12-24 пользователь поручил «Подготовь план и начни реализацию». Это разрешение первого офлайн-шага, не новых сетевых порций/файлов или официального запуска.
**Tests:** обязательны по FR-027/SC-001–SC-012 и конституции. Сначала отрицательные/контрактные тесты, затем код. Каждый checked — проверенное действие, не согласование всего переноса.
**Organization:** сначала setup/основание, затем пять историй. [P] означает разные файлы при выполненных зависимостях, не поручение запускать агентов. Все пути от корня проекта.

## Phase 1: Setup

- [x] T001 Проверить целевой Node, прежние тесты и чистое offline npm ci старого lockfile в отдельной Temp-копии; записать версии/метод/результат в docs/validation/002-content-pilot.md без изменения рабочего node_modules и lockfile.
- [x] T002 Добавить игнорирование .migration/.generated в .gitignore, зафиксировать поручение/границы реализации в specs/002-expand-site-content/plan.md и docs/project-journal.md.

## Phase 2: Foundational — первый пилот и основание полного переноса

Ни одна пользовательская история не считается готовой по успешному пилоту. Обычный показ не переключается до T017.

- [x] T003 [P] Создать tests/migration/render.test.mjs: известные токены, экранирование текстов, однократная подстановка, относительные пути и точное сохранение пяти HTML; получить ожидаемый fail до T004.
- [x] T004 Реализовать ограниченный renderer в tools/site/render.mjs и единый src/templates/page.html по прежней оболочке; не менять SCSS/JS/содержание, проверить T003.
- [x] T005 Создать tests/migration/prepare.test.mjs: изоляция run-каталогов, запрет symlinks/небезопасных путей, точный allowlist ресурсов, отказ при изменении неперенесённой оболочки; fail до T006.
- [x] T006 Реализовать tools/site/prepare.mjs: временный адаптер пяти доверенных HTML/manifest001 → новый .generated/pilots/run-*/site; без raw/сети/перезаписи прежних файлов, с точным сравнением старого и нового HTML.
- [x] T007 Создать tests/migration/pilot.test.mjs и вынести общий проверяющий выходных файлов в tools/site/audit.mjs, сохранив отрицательные примеры tests/build/dist.test.mjs; проверить неполный режим, ресурсы, подкаталог и отказ на неизвестные аргументы до T008.
- [x] T008 Реализовать tools/site/pilot.mjs и npm-команды site:pilot/test:pilot в package.json: новый root/input Vite, fresh staging с emptyOutDir false, аудит и отчёт вне build, без замены dist; пройти все тесты пилота и прежние проверки.
- [x] T009 Проверить локальный HTTP-пилот в браузере на 360/1440, ссылки/меню/клавиатуру/no-JS; записать фактическое покрытие и непроверенные части в docs/validation/002-content-pilot.md, не заявляя полную браузерную матрицу функции.
- [x] T010 Создать tests/migration/registry.test.mjs для контейнера/среза/очередей/проблем/снимков: пустой реестр, неверные состояния/даты/ссылки и ложная полнота отклоняются.
- [x] T011 Реализовать базовые инварианты в tools/site/check.mjs по data-model.md: Snapshot.id/mode/cutoffAt/cutoffApprovalRef/sourceOrigins/discoveryState/specVersionRef/reviewedAt/claim; Capture.id/addressId/batchId/requestedUrl/finalUrl/retrievedAt/httpStatus/contentType/declaredCharset/representation/localEvidencePath/evidenceSize/evidenceSha256/readMethod/verificationScope/transportState/decodeState/issueIds/discoveredAddressIds/linkExtractionState; Issue.id/objectKind/objectId/reason/state/decisionOwnerRole/decisionRef/scopeImpact/evidenceRefs/resolvedAt; Discovery.seedAddressIds/visitedCaptureIds/frontierAddressIds/classifiedAddressIds/closedArchiveIds/boundaryEvidenceRefs/pendingIssueIds; контейнер schemaVersion и ID/ссылки коллекций.
- [x] T012 Создать начальный src/content/site/registry.json по прежним источникам и разрешённым локальным свидетельствам; точные даты сохранить в data-model.md Address.observations.kind/sourceUrl/retrievedAt/evidenceRef, полные статусы не повышать, недостающие доказательства оставить проблемами; протокол импорта в docs/content-migration/registry-import.md. Само создание реестра не закрывает frontier/архивы.
- [ ] T013 Подготовить tests/migration/collection.test.mjs и tools/migration/collect.mjs с default-deny без сети в тестах по data-model.md Batch.id/approvalRef/approvedAt/sourceOrigins/seedAddressIds/allowedKinds/maxRequests/maxBodyBytes/minIntervalMs/allowRedirects/state/attemptIds/stopReason/reportPath; все ограничения M1–M2, остановка/лимиты/TLS/собственные процессы. Реальный запуск — только по новому согласию.

  Прогресс 2026-12-25: T013 частично — `collection.test.mjs` (90 синтетических/локальных тестов), офлайн-ядро `collect.mjs`, append-only `collection-store.mjs`. Прямой запуск отказывает до сети; реального браузерного адаптера/CLI и полного контроля Batch ещё нет. TLS/подресурсы/собственные процессы не объявляются проверенными по имитации. T013 остаётся unchecked, всего 12/44; T014 не начата. [Протокол и оставшаяся работа](../../docs/content-migration/collection-foundation.md).

  Следующее продолжение 2026-12-25: добавлены `browser-transport.mjs`, локальный `browser-host.mjs`, `cdp.mjs`, тесты протокола и реального браузера. `test:collection` 122/122, общий набор 555/555, отдельный loopback-прогон 11/11. До закрытия T013 остаются граница maxBodyBytes внутри браузера, внешний host/CLI и полный registry-контроль Batch. Нельзя выдать IO.read-бюджет за предел всего сетевого чтения; задача остаётся unchecked, T014 не начата, всего 12/44. [Факты и ограничения](../../docs/validation/002-collection-browser.md).

- [x] T014 Подготовить tests/migration/import.test.mjs и tools/migration/import.mjs: инертный offline-разбор, допустимая семантика/атрибуты, точный cp1251/UTF-8, issue вместо потери значимого содержания; учесть различия представлений Capture и потерянные Temp-файлы. Не загружать источник автоматически.
- [x] T015 Расширить tools/site/prepare.mjs до проверенного registry/body/assets и .generated/site с контролем владения/состава; добавить тесты в tests/migration/prepare.test.mjs. После переключения единственный редактируемый состав — src/content/site/, не старые HTML.
- [x] T016 Реализовать tools/site/build.mjs и tools/site/dev.mjs: явные preview/release, release по умолчанию, безопасная staging-сборка/документы/promote с сохранением прежнего dist и остановкой на незнакомых файлах; негативные тесты в tests/migration/build.test.mjs.

  Прогресс 2026-12-25 по «Продолжай выполнять, выполняй все, что не требует моего вмешательства»: T014–T016 проверены независимо от заблокированной сети на синтетических данных. Новые проверки подготовки вынесены в отдельные `prepare-registry.test.mjs`/`fragment.test.mjs`, прежний `prepare.test.mjs` сохранён. Основной набор **666/666**, импорт **49/49**, подготовка/сборка **61/61**, отдельные браузерные прогоны импорта **8/8** и пакета **14/14**, прежний dist **19/19**. Все обычные команды показа остаются прежними. [Протокол/команды/границы](../../docs/validation/002-import-and-foundation.md). Настоящий registry неизменён: 0 Capture, 5 metadata-only материалов. Это готовность инструментов, не перенос материалов или приёмка историй; T013/T017 открыты, всего **15/44**.
- [ ] T017 Подключить новые dev/build/build:preview/site:check/site:prepare/test:dist в package.json/vite.config.js; перевести живые tests/contracts/pages.test.mjs и tests/build/dist.test.mjs на активные входы/реестр с сохранением всех прежних смысловых отрицательных проверок и пяти обязательных путей.

## Phase 3: US1 — найти рубрику и понять структуру (P1)

**Independent Test:** одно направление с вложенной рубрикой, прямым входом/родителем, ссылками карты и управлением клавиатурой; полная приёмка охватывает все рубрики реестра.

- [ ] T018 [P] [US1] Создать tests/migration/navigation.test.mjs: циклы/родители/выбранная страница, четыре направления, приоритеты, длинные подписи, безымянные пункты и no-JS.
- [ ] T019 [US1] Реализовать Section в tools/site/check.mjs и src/content/site/registry.json по data-model.md Section.id/title/parentId/order/kind/landingMaterialId/sourceAddressIds/childrenOrder/structureState/issueIds; исходные рубрики scope не терять, неготовые ссылки не имитировать.
- [ ] T020 [US1] Реализовать навигацию/родителей/крошки из Section/Use в tools/site/render.mjs и src/templates/page.html; не добавлять JS-зависимость содержания/ложный aria-current.
- [ ] T021 [US1] При необходимости дополнить src/styles/components/_navigation.scss и src/scripts/navigation.js только после проверки gov-design; сохранить 48rem/нативные кнопки/Escape/focus и URL при раскрытии.
- [ ] T022 [US1] Последовательно пополнить src/content/site/registry.json всеми обнаруженными рубриками/подразделами из разрешённых порций, проверить связи меню/карты/содержимого; новые сетевые порции отдельно согласовывать в docs/content-migration/plan.md.
- [ ] T023 [US1] Провести независимый сценарий и матрицу длинных пунктов/родителей на реальных страницах; сохранить docs/validation/002-navigation.md.

  Прогресс 2026-12-26 по «Продолжай»: T018–T021 реализованы и проверены **в отдельном preview**, не как завершение зависимого этапа до T013/T017. Section-валидатор, каталог четырёх направлений, крошки/родитель/контекстная ветвь;61наблюдаемаярубрика по scope, три новых реальных корня направлений (всего8reviewed:1full/7excerpt). T022 не завершена по61рубрике, полная T023/US1 не принята по одной порции. [Состав, источники, команды и пределы проверки](../../docs/validation/002-navigation.md). Тесты797/797, навигация29/29, основание63/63, reviewed30/30, прежнийdist19/19; отдельный реальный браузер40/40 (39подслучаев+родитель),8×360/1440/клавиатура/no-JS/подпапка/localGolos/контрастmin6,976:1. Native text-onlyzoom/скринридер/полнаяcrossbrowserматрица не проверены. Изолированная сборка и новый собственный показ на5174 работают; обычные команды/старыйdist не переключены. ОбщийT013/M2, T017 и release остаются открытыми; новыхcheckedзадач полного плана нет: **15/44**. НовыхGET/вложений/зависимостей/публикации нет.

## Phase 4: US2 — полное содержание и адресные варианты (P1)

**Independent Test:** готовая рубрика/полный материал и проверенная группа адресов ведут к одной цели; отличающаяся редакция остаётся отдельной, все связи/якоря верны.

- [ ] T024 [P] [US2] Создать tests/migration/materials.test.mjs: полный/сокращённый текст, метаданные/кодировка, доказательства alias, различные редакции и якоря.
- [ ] T025 [US2] Реализовать в tools/site/check.mjs ограничения из data-model.md Material.id/kind/title/sectionId/targetPath/bodyPath/publishedAt/sourceOrder/primaryAddressId/sourceAddressIds/captureIds/assetIds/revisionLabel/contentState/contentExtent/processingNotes/reviewedAt/reviewEvidenceRefs/issueIds; Address.id/originalUrl/discoveredOnCaptureIds/relation/materialId/assetId/classificationState/inclusion/decisionRef/aliasEvidence/fragmentMap/issueIds; Use.id/materialId/targetId/targetKind/sourceCaptureId/originalHref/originalFragment/targetFragment/label/contentId/state.
- [ ] T026 [US2] Переносить полные проверенные фрагменты в src/content/site/bodies/ по рубрикам из разрешённых источников; сохранять редакции/метаданные/обработку и точные источники, не восстанавливать отсутствующие тексты. После каждой порции — протокол в docs/content-migration/.
- [ ] T027 [US2] Сверить каждый материал и все source→target/fragment в registry, повторить разные редакции/переходы; результаты в docs/validation/002-materials.md, неполноту оставить открытой.

## Phase 5: US3 — архивы новостей и событий (P1)

**Independent Test:** две публикации с архивной страницы, точные даты/порядок и возвраты; разные обновления одной цели не исчезают. Полный сценарий требует доказанной границы всех архивов.

- [ ] T028 [P] [US3] Создать tests/migration/archives.test.mjs: равные даты, root/page1, циклы/многоточие, разные события одной цели и точные обратные списки.
- [ ] T029 [US3] Реализовать ограничения/отображение в tools/site/check.mjs и tools/site/render.mjs по data-model.md Archive.id/title/kind/sectionId/rootAddressIds/pageIds/orderingRule/boundaryState/boundaryEvidenceRefs/issueIds; ArchivePage.id/archiveId/materialId/addressIds/position/entryIds/paginationAddressIds/captureIds/reviewState/terminalEvidence; ArchiveEntry.id/archiveId/pageId/entryKind/sourceLabel/publishedAt/sourceOrder/sourceAddressIds/targetMaterialId/reviewState/issueIds.
- [ ] T030 [US3] Обследовать и переносить весь включённый архив отдельно разрешёнными порциями в src/content/site/registry.json и bodies/; границы/циклы/события фиксировать в docs/content-migration/archives.md, номер последней видимой страницы не считать доказательством конца.
- [ ] T031 [US3] Проверить все записи/точные возвраты и независимый сценарий архива; записать docs/validation/002-archives.md без подмены неизвестной границы закрытым статусом.

## Phase 6: US4 — образование и локальные документы (P1)

**Independent Test:** прямой вход в образовательный подраздел, локальный файл правильной редакции с названием/форматом без внешней сети; недоступный/неразрешённый файл явно не готов.

- [ ] T032 [P] [US4] Создать tests/migration/assets.test.mjs: побайтовые копии/целостность/редакции/подписи, неполученные файлы, права, неизвестные форматы и ссылки из подпапки.
- [ ] T033 [US4] Реализовать Asset в tools/site/check.mjs и явную поставку в prepare.mjs/build.mjs по data-model.md Asset.id/kind/title/format/sourceAddressIds/captureId/revisionLabel/rightsState/transferState/approvedPath/byteSize/sha256/documentTargetPath/alt/decorative/uses/issueIds; не исполнять пакеты, не считать href гарантией копирования.
- [ ] T034 [US4] Реализовать образовательную иерархию/документные подборки в src/content/site/registry.json, bodies/ и при необходимости src/styles/components/_documents.scss; полные названия/форматы/состояния до перехода, размеры только подтверждённые.
- [ ] T035 [US4] После отдельного согласования каждой файловой порции получить/проверить разрешённые документы/изображения в src/content/site/assets/, обновить точные редакции/связи и docs/content-migration/files.md; внешние сайты/медиа не включать автоматически.
- [ ] T036 [US4] Проверить все локальные файлы и сценарий образования/no-JS/offline/длинные таблицы; результаты docs/validation/002-education-documents.md, неполученные файлы не закрывать.

## Phase 7: US5 — проверить полноту (P2)

**Independent Test:** одна порция сверяется от исходного адреса до фактической цели; открытая очередь/файл/архив не позволяет заявить полный перенос.

- [ ] T037 [P] [US5] Создать tests/migration/completeness.test.mjs: пустой/урезанный реестр, недоказанные границы/исключения/срез, несовпадение counters и фактического состава, release default/preview.
- [ ] T038 [US5] Завершить release-gates в tools/site/check.mjs на основе Snapshot/Discovery/Issue из data-model.md и всех связей материалов/архивов/файлов; вычислять claim и знаменатели, не доверять записанному 100%.
- [ ] T039 [US5] Реализовать tools/site/report.mjs и site:report в package.json: раздельные адреса/материалы/страницы/события/файлы, источники/даты/влияние исключений и фактические проверки без raw/секретов.
- [ ] T040 [US5] Согласовать окончательный cutoff/состав и решения открытых проблем, проверить все извлечённые ссылки/очереди/границы в src/content/site/registry.json и docs/content-migration/completion.md; без новых согласований не закрывать gates административно.

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T041 Повторить все автоматические проверки/чистую установку/изолированную сборку по specs/002-expand-site-content/quickstart.md на целевом Node, записать docs/validation/002-expand-site-content.md; проверить отсутствие служебных данных/необъявленных ресурсов/потери прежних путей.
- [ ] T042 Провести полную матрицу типов и уникальных случаев 360/1440, Firefox native text-only до 200%, обе клавиатурные последовательности, измеренный контраст/alt/no-JS/offline/подпапка только из конечного пакета; записать docs/validation/002-expand-site-content.md, не выдавая непроверенное за PASS.
- [ ] T043 Обновить README.md, docs/demo-guide.md и specs/002-expand-site-content/quickstart.md действующими командами/датой среза/ограничениями, передать проверенный пакет и отчёт пользователю без публикации или вымышленных отзывов руководства.
- [ ] T044 Завершить сверку SC-001–SC-012/конституции и статусов specs/002-expand-site-content/tasks.md; сохранить переписку и реальные команды/источники в docs/history/2026-12-24.md и docs/project-journal.md без чувствительных данных. До полного выполнения оставлять незакрытые задачи видимыми.

## Dependencies & Execution Order

- T001 → T002 → пилот T003–T009; внутри пар тесты выполняются до соответствующего кода. T003 независим от настройки ignore; [P] не отменяет TDD.
- T010–T017 — после успешного технического пилота; все истории требуют завершённого основания. Проверки отдельных сущностей в историях дополняют базовую валидацию.
- US1–US4 могут проверяться независимо по готовой порции, но общий check/render/registry редактируется последовательно; рекомендуемый порядок US1 → US2 → US3 → US4 → US5.
- T022/T026/T030/T035 зависят от наличия разрешённого содержания. При необходимости сети остановиться и согласовать следующую конкретную порцию; пользовательское поручение реализации не увеличивает сетевые лимиты.
- T038 объединяет проверки всех историй; T040 и T041–T044 требуют закрытого реестра. Дата среза и права файлов не назначаются произвольно.

## Parallel Examples

После основания могут независимо готовиться тестовые файлы: US1 T018/navigation, US2 T024/materials, US3 T028/archives, US4 T032/assets, US5 T037/completeness. Это примеры организации файлов, не запуск агентов. Реализация общих check.mjs/render.mjs и редактирование registry идут последовательно.

## Implementation Strategy

Первый результат — обратимо изолированный пилот пяти прежних страниц, не расширенный сайт. Следующий показ — US1 на проверенной порции направления; затем полный текст/архивы/локальные файлы. Все промежуточные результаты маркируются preview. История 001 и её 39 задач не переоткрываются. Коммит/push/публикация не выполняются без поручения.

Всего 44 задачи: setup 2, основание 15, US1 6, US2 4, US3 4, US4 5, US5 4, завершение 4. Реализация начинается с T001–T009; оставшиеся задачи не заявляются выполненными по одному пилоту.

**Контрольная точка 2026-12-24:** T001–T009 выполнены, 9/44. [Протокол пилота](../../docs/validation/002-content-pilot.md). Полное основание ещё не готово, ни одна история полного расширения не принята; следующий шаг T010–T012 — реестр и его проверки, без новой сети.

**Следующая контрольная точка 2026-12-24:** по сообщению «выполняй» завершены T010–T012, **12/44**. [Реестр/метод/проверки](../../docs/content-migration/registry-import.md): 67 адресов, 5 metadata-only материалов, 8 открытых вопросов, captures 0; полный release запрещён. Следующие T013/T014 пока не выполнены, сетевой запуск не разрешён.

**Контрольная точка 2026-12-25:** по «Продолжай» подготовлены офлайн-ядро и локальное хранилище T013, 90/90 тестов. [Область и остаток](../../docs/content-migration/collection-foundation.md). T013 частично и unchecked; T014 не начата, **12/44** остаётся фактическим числом завершённых задач. Сеть и действующий показ не включались.

**Следующая контрольная точка 2026-12-25:** по «Продолжаем» добавлен [локальный браузерный адаптер](../../docs/validation/002-collection-browser.md), 122/122 unit/контрактных проверок ограничителя и 11/11 в отдельном браузерном loopback-прогоне. Сеть старого сайта и показ не включались. Из-за непроверенной границы буферизации и неподключённых внешнего host/CLI/Batch-контроля T013 остаётся открытой, **12/44**, T014 не начата.

**Актуальная контрольная точка 2026-12-25:** завершены T014–T016 — офлайн-импортёр draft-кандидатов, подготовка reviewed-состава и изолированные build/dev/promote. **15/44**; [результаты и ограничения](../../docs/validation/002-import-and-foundation.md). T013 не закрыта и контракт M2 не ослаблен. T017 и истории не приняты до готовности основания/реального содержания; для следующего фактического наполнения требуется отдельное разрешение на обработку ранее полученных Temp-снимков. Автоматического переключения или новой сетевой порции нет.

**Последующее разрешённое продолжение 2026-12-25:** по «хорошо, продолжай» сохранены все 60 пар прежних HTML/UTF-8 и минимальные протоколы; в отдельном приватном рабочем реестре — 60 Capture, после инертного разбора — 60 draft-кандидатов, 303 группы диагностик/4738 повторов. [Артефакты и факты](../../docs/content-migration/legacy-evidence-import.md). Это не канонические bodies/registry и не reviewed/full, T022/T026 не закрываются по кандидатам. Главная и прежняя статья не входят в эти источники; обычный показ не переключён. Основные тесты 686/686, test:legacy-adoption 18/18, import 50/50, browser-import 8/8 и collection 11/11 отдельно, dist19/19. Новых checked-задач нет: **15/44**, T013/T017 открыты, сеть/вложения не разрешались.

**Продолжение 2026-12-25–26:** по «Продолжай. Сохранни нужные копии которых не хватает.» сохранена найденная старая browser-decoded UTF-8 копия главной (11690байт, день получения2026-12-24 без вымышленного времени). Выполнена техническая сверка61/61 и подготовлены61 отдельное draft-предложение нормализации внешнего td.main→div; [протокол и границы](../../docs/content-migration/point-evidence-and-review.md). Канонический registry/показ не менялись, исходные bytes/прошлые draft не перезаписывались,0материалов reviewed/full. Статья локально в проверенных местах не найдена; новая сеть не включена, исключение из M2 лишь предложено. Общие тесты713/713, point-adoption16/16, content-review9/9, import52/52, отдельный browser-import8/8, dist19/19. **15/44**, T013/T017 и истории остаются открытыми.

**Следующее продолжение 2026-12-26:** по отдельному «разрешаю» исполнен1GET статьи, HTTP200/cp1251/7930байт с принятой границей до1МиБ приложениямвыданного/сохранённого тела, не внутреннего буфера. [Разовое исключение/протокол](../../docs/content-migration/article-once-20261226.md). Обе недостающие копии теперь сохранены; доступны62исходника и все5первичныхисточников прежних маршрутов, но не reviewed/full страницы. Статья офлайн сверена по5группам, её5групп/17повторов замечаний открыты, каноническийregistry/показ прежние. Тесты736/736, article-once21/21, отдельныйabout:blank smoke1/1 и прежнийbrowser-collection11/11,dist19/19. Разрешение использовано, повтораGET нет; общийT013/M2 не закрываются таким исключением. **15/44**, T013/T017 и истории остаются открытыми.

**Первая видимая порция 2026-12-26:** по «Продолжай, если задачи можно выполнить без моего участия то выполняй» выполнена офлайн-сверка точных границ первых пяти материалов и подготовлен **новый отдельный предпросмотр**. [Протокол/проверки/запуск](../../docs/content-migration/first-reviewed-preview.md). Канонические registry/bodies теперь содержат5reviewed (1fullосновнойтекст/4excerpt),5Capture,56Use,94Address;8issues/frontier94 остаются открытыми. Добавлен узкий вариант происхождения историческойточечнойглавной без вымышленногоBatch/времени. T026/T027 выполнены **только для этой порции**, задачи полного состава остаютсяunchecked. T017 и обычныйdev/build/preview/test:dist не переключены;T013/M2 по-прежнемуopen. Тесты765/765,новыйцелевойнабор28/28,прежнийdist19/19; отдельныйреальныйpreview81локальнаяпроверка вYaBrowser26.11.0.0,360/1440,клавиатура/no-JS/подпапка/шрифты/contrastmin6,976:1,cleanupclosed. Native text-onlyzoom этойпорции не заявляется. НовыхGET/вложений/зависимостей/публикации нет. По-прежнему **15/44** завершённых задач полного этапа, но новый состав уже можно увидеть отдельной командой.
