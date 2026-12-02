# T004 — проверка установленного инструментария

**Дата**: 2026-12-02. **Ветка**: `01.start`.
**Объём**: только T004 из [tasks.md](../../specs/001-create-site-prototype/tasks.md).

## Исходное состояние и результат

До выполнения текущих команд уже существовали `node_modules/` и отслеживаемый Git
`package-lock.json`. Обнаружены именно согласованные Vite 8.4.0 и Sass 1.108.2.
Повторная установка, `npm ci`, обновления и автоматические исправления не выполнялись.
Исходная команда установки, её исполнитель и первоначальные предупреждения не устанавливались.

T004 завершена проверкой имеющегося результата установки. `package.json`, lockfile,
`.gitignore` и `vite.config.js` сохранены без изменений. T005 и следующие задачи не начаты.

## Проверки

| Проверка | Метод | Фактический результат |
| --- | --- | --- |
| Качество требований | Все Markdown-чек-листы каталога checklists | requirements.md: 16/16, PASS; маркеры не менялись |
| Среда | `node --version`, `npm --version` | v24.12.0 и 11.6.2 |
| Прямые зависимости | `npm ls --depth=0 --json` | Только sass 1.108.2 и vite 8.4.0 |
| Дерево зависимостей | `npm ls --all --json` | Успешный код завершения, ошибок invalid/missing/extraneous нет |
| Lockfile | Node: JSON + assert | Формат v3, имя/версия корня, engines и devDependencies соответствуют package.json |
| Источники и целостность | Проверка записей lockfile | Все 62 записи зависимостей имеют HTTPS npm registry URL и SHA-512 integrity; все помечены dev |
| Фактические версии | package.json каждого имеющегося пакета | Все 25 установленных пакетов совпадают с версиями lockfile |
| Аудит | `npm audit --json` | 0 info/low/moderate/high/critical; total=0 |
| Vite CLI | `node node_modules/vite/bin/vite.js --version` | vite/8.4.0 win32-x64 node-v24.12.0 |
| Sass CLI | `node node_modules/sass/sass.js --version` | 1.108.2 compiled with dart2js 3.13.7 |
| Чтение конфигурации самим Vite | `resolveConfig({ configLoader: 'native' }, 'build')` | PASS: MPA, относительный base, отключённый publicDir, пять HTML-входов |
| Настройки локального просмотра | Проверка результата resolveConfig | host 127.0.0.1, порты 5173/4173 и strictPort сохранены |
| Sass modern API | `compileString` со встроенным sass:math | PASS: SCSS с math.div скомпилирован в памяти в width: 1px |
| Границы этапа | Проверка отсутствия файлов | Нет пяти HTML, src/, tests/ и dist/; серверы не запускались |

Вызов resolveConfig использует название режима `build`, но **не выполняет сборку**.
Первый диагностический вызов с loader `runner` прошёл, но Vite предупредил о его
устаревании перед Vite 9. Повторная проверка с `native` прошла без этого предупреждения.
В проектную конфигурацию configLoader не добавлялся; её штатный загрузчик не менялся.

Проверка integrity здесь подтверждает наличие контрольных сумм в lockfile, а не
независимую повторную загрузку и пересчёт всех архивов. `npm audit` проверяет известные
уязвимости по доступным данным на момент запроса, не гарантирует отсутствие любых рисков.

## Состав и лицензии

В lockfile 62 записи пакетов (без корня проекта); физически установлены 25.
Отсутствующие 37 записей отмечены optional и относятся к платформенным вариантам,
не требуемым для текущего Windows x64. Они не дополнялись пакетами других платформ.
Необязательные peer-интеграции Vite также не устанавливались.

Метаданные отдельно опубликованных пакетов:

| Лицензия | Записей в lockfile | Установлено |
| --- | ---: | ---: |
| MIT | 47 | 20 |
| Apache-2.0 | 1 | 1 |
| MPL-2.0 | 12 | 2 |
| ISC | 1 | 1 |
| BSD-3-Clause | 1 | 1 |

| Установленный пакет | Версия | Заявленная лицензия |
| --- | --- | --- |
| @oxc-project/types | 0.160.0 | MIT |
| @parcel/watcher | 2.6.0 | MIT |
| @parcel/watcher-win32-x64 | 2.6.0 | MIT |
| @rolldown/binding-win32-x64-msvc | 1.3.4 | MIT |
| @rolldown/pluginutils | 1.1.1 | MIT |
| chokidar | 5.0.0 | MIT |
| detect-libc | 2.1.2 | Apache-2.0 |
| fdir | 6.5.0 | MIT |
| immutable | 5.2.1 | MIT |
| is-extglob | 2.1.1 | MIT |
| is-glob | 4.0.3 | MIT |
| lightningcss | 1.33.0 | MPL-2.0 |
| lightningcss-win32-x64-msvc | 1.33.0 | MPL-2.0 |
| nanoid | 3.3.20 | MIT |
| napi-windows-process-start-time | 0.1.0 | MIT |
| node-addon-api | 7.1.1 | MIT |
| picocolors | 1.1.1 | ISC |
| picomatch | 4.0.7 | MIT |
| postcss | 8.5.34 | MIT |
| readdirp | 5.1.1 | MIT |
| rolldown | 1.3.4 | MIT |
| sass | 1.108.2 | MIT |
| source-map-js | 1.3.0 | BSD-3-Clause |
| tinyglobby | 0.2.17 | MIT |
| vite | 8.4.0 | MIT |

Проверено наличие лицензионных файлов в каталогах установленных пакетов: у 24 из 25
есть LICENSE/аналог. У `@rolldown/binding-win32-x64-msvc` отдельного LICENSE в пакете нет;
MIT заявлена в его package.json и lockfile. LICENSE родительского rolldown прочитан.
Это оговорка инвентаризации, а не повод молча заменять пакет или выдавать юридическое заключение.

Метаданные пакетов не исчерпывают лицензии встроенного в них кода:

- `node_modules/vite/LICENSE.md` содержит MIT самого Vite и уведомления bundled dependencies,
  в том числе MIT, ISC, BSD-2-Clause и CC0-1.0.
- `node_modules/sass/LICENSE` содержит лицензию самого Sass и дополнительные уведомления,
  включая Apache License и ISC.
- Прочитаны MPL-2.0 в LICENSE обоих установленных lightningcss-пакетов, Apache-2.0 у
  detect-libc и BSD-3-Clause у source-map-js. Простое совпадение подстроки ISC внутри
  слова DISCLAIMED не использовалось как классификация: source-map-js проверен по тексту.

Это инструменты разработки; прямых runtime-зависимостей у проекта нет. Инвентаризация
не является одобрением юридической службы учреждения и не определяет лицензию будущего
сайта. Перед распространением инструментов, их модификаций или готовой сборки нужно
проверить применимые уведомления и фактический состав распространяемых файлов.

## Контроль неизменности

До и после проверок SHA-256 исходных файлов:

| Файл | SHA-256 |
| --- | --- |
| package.json | 38a044da649420db4817c11d536e613451691aa1762a0251ca24db74053d2ea3 |
| package-lock.json | 7b56f492494873c721b7bc01d44a7439cfec1a5e128b35dca05e301608ae70e1 |
| vite.config.js | 280a6a6cabf20d67cd81e4229b9834182c6e754e977e04ce97ac347594c1fc6b |
| .gitignore | 1e02ecd2a8ff5fdbe1af84d511fc094c63c277de29990e8db4fef8195fa7ec16 |

Реальный build, dev/preview, тесты приложения, проверка страниц и воспроизводимость
через npm ci ещё не выполнялись. T004 не подтверждает готовность самого прототипа.
