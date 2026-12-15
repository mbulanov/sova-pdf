# Sova PDF

Офлайн-инструмент для PDF на Mac и Windows: поменять или удалить текст,
снять свой пароль, сжать картинки внутри. Файлы не покидают компьютер.
Часть семьи [Umio](https://umioapps.com/). Приватный проект Михаила Буланова.

Внутри — [BentoPDF](https://github.com/alam00000/bentopdf) 2.8.12 (AGPL-3.0)
в Electron 45.6.2. Обёртка (`main.js`) отдаёт страницы BentoPDF с диска и
блокирует любые запросы в сеть. Библиотеки, которые BentoPDF обычно грузит с
CDN (PyMuPDF, Ghostscript, CoherentPDF, PDFium, шрифты), лежат внутри
приложения и подставляются по тем же адресам.

## Сборка

Нужны macOS, Node.js 22 или новее и `uv` (для тестовых PDF).

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci
npm run fetch          # BentoPDF и библиотеки в site/ и vendor/, проверка SHA-256
npm start              # запуск из исходников
npm run release        # release/: dmg для Apple Silicon и Intel, zip для Windows
```

`npm run release -- darwin-arm64` собирает одну платформу.
Сборка для Windows делается на Mac, без Wine.

## Тесты

```bash
uv run --with pymupdf==1.26.5 python test/make_fixtures.py   # test/fixtures: sample.pdf, locked.pdf
node test/e2e.mjs dev test/runs/dev test/fixtures/sample.pdf test/fixtures/locked.pdf edit,compress,unlock
uv run --with pymupdf==1.26.5 python test/check_outputs.py test/runs/dev
```

Вместо `dev` можно передать путь к исполняемому файлу собранного приложения,
например `"dist/Sova PDF-darwin-arm64/Sova PDF.app/Contents/MacOS/Sova PDF"`.
Тест правит «Wrold» на «World», сжимает картинки и снимает пароль `test123`.
В тестах только синтетические PDF; настоящие документы в репозиторий не кладём.

## Статус (0.1.0, 15 декабря 2026)

Проверено на Mac с Apple Silicon:

- замена текста, сжатие и снятие пароля в собранном приложении;
- PDF-редактор с вкладкой Redact открывается, PyMuPDF и Ghostscript работают
  из встроенных копий; русский интерфейс открывается;
- во время тестов не было исходящих соединений (выборочная проверка `lsof`);
  в журнале сети только встроенные библиотеки.

Не проверено: сборка для Intel (нет Rosetta на Mac mini) и Windows (не
запускалась), системное окно «Сохранить как», первый запуск через Gatekeeper,
сама операция Redact.

Ограничения:

- подписи нет: Mac просит «Всё равно открыть» в «Конфиденциальность и
  безопасность», Windows показывает SmartScreen («Подробнее» → «Выполнить в
  любом случае»);
- внутри окна интерфейс BentoPDF с его названием и логотипом, иконка
  приложения тоже от BentoPDF;
- OCR (распознавание сканов) не входит.

## Лицензия

AGPL-3.0, как у BentoPDF. Если приложение распространяется за пределы
компании или публикуется на umioapps.com, исходный код нужно открыть и
сохранить упоминание BentoPDF.
