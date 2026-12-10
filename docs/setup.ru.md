# Настройка Terminal Backend

[English version](setup.md)

Здесь всё, что нужно сделать после установки плагина: выбрать Rex или tmux, сделать так, чтобы
Orca запускала через плагин каждого агента, проверить, что всё работает, и перейти с tmux на Rex.
Те же шаги, с состоянием вашего компьютера напротив каждого, показывает панель **Terminal
Backend** в правой боковой панели Orca.

## Что меняется

Без плагина терминал живёт в собственном терминальном процессе Orca и завершается, когда
закрывается его панель или Orca. С плагином программа в панели Orca (агент вроде Claude Code или
Codex, или ваш shell) работает в бэкенде:

- **Rex**: на каждую рабочую область Orca одна сессия Rex с именем `Orca · <рабочая область>`,
  в ней по вкладке на терминал (`Orca: claude`, `Orca: zsh`). Терминал продолжает работать
  в сервере Rex, а Rex for Mac и Rex for iPhone открывают тот же терминал вместе с историей.
- **tmux**: на каждую панель Orca одна сессия tmux с именем `orca-<id>`.
- **Orca (built-in)**: ничего не меняется, плагин не вмешивается.

Панель Orca по-прежнему показывает терминал: вы печатаете в ней как обычно, Orca показывает
состояние агента, открывает ссылки и читает терминал.

## 1. Проверьте требования

- **macOS или Linux.** В Windows плагин ничего не делает.
- **Rex 1.0 или новее** для бэкенда Rex:
  - Mac: установите **Rex for Mac** с <https://www.superlogical.com/rex> в `/Applications` или
    `~/Applications`. Внутри приложения есть сервер Rex и команда `rex`.
  - Linux: установите сервер Rex
    (<https://www.superlogical.com/rex/docs/linux/installation>), чтобы `rex` был в `/usr/bin`,
    `/usr/local/bin` или `~/.local/bin`. Приложения Rex для Linux пока нет: его терминалы
    открываются из Rex for Mac или iPhone.
- **tmux** для бэкенда tmux: в `/opt/homebrew/bin`, `/usr/local/bin` или `/usr/bin`
  (на Mac: `brew install tmux`).

`rex` или `tmux` лежит в другом месте? Укажите полный путь в настройке плагина **rex command** или
**tmux command**.

## 2. Установите и одобрите плагин

Установите **Terminal Backend** из списка плагинов Orca (**Settings → Plugins**) или в терминале:

```sh
orca plugin install Sergei-Popov/orca-terminal-backend@v0.1.0
```

Прежде чем запустить плагин, Orca покажет, что ему нужно:

- выполнять свой код на вашем компьютере (он запускает Rex или tmux и связывает с ними ваши
  терминалы);
- читать список рабочих областей (чтобы не трогать SSH-области);
- хранить свои настройки.

Плагин добавляет команды, начинающиеся с **Terminal Backend:**, пункт в строке состояния, панель
**Terminal Backend** и обработчик запуска агентов. Одобрите его (в терминале повторите команду
с флагом `--approve`, который она напечатает).

При запуске плагин ставит небольшую среду выполнения в `~/.local/share/orca-terminal-backend`.
Других файлов и настроек Orca он не меняет.

## 3. Выберите бэкенд

По умолчанию выбран Rex. Изменить можно любым способом:

- в панели **Terminal Backend** в правой боковой панели, карточка **Backend**;
- в **Settings → Plugins → Terminal Backend → Terminal backend**;
- командами **Terminal Backend: Run Terminals in Rex**, **Terminal Backend: Run Terminals in tmux**
  и **Terminal Backend: Use Orca's Built-in Terminal**;
- пунктом **Rex** в строке состояния: он переключает между Rex и встроенным терминалом Orca.

Ещё две настройки:

| Настройка | Значения |
| --- | --- |
| **Run in the backend** | **Agent terminals** (по умолчанию): только агенты, которых запускает Orca. **All terminals**: ещё и каждый новый терминал. Для этого нужен шаг 4. |
| **When an Orca terminal closes** | **Close it too** (по умолчанию). **Keep it running**: терминал продолжает работать в Rex или tmux, и его можно открыть там позже. |

Изменения действуют на терминалы, открытые после них. Уже открытые остаются, где были.

Уже на этом шаге агенты, которых вы запускаете из Orca, работают в бэкенде.

## 4. Сделайте лаунчер плагина оболочкой Orca по умолчанию (рекомендуется)

Плагин перехватывает агентов в момент, когда Orca их запускает. Агенты, которых Orca
**возобновляет** (после перезапуска Orca или через Resume в истории сессий агента), и обычные
терминалы этот момент обходят. Чтобы и они работали в бэкенде, сделайте лаунчер плагина
оболочкой Orca по умолчанию. Плагины не могут менять настройки Orca, поэтому это делается один
раз вручную:

1. Откройте панель **Terminal Backend**. Шаг **Default shell** показывает путь к лаунчеру для
   вашей оболочки, например:

   ```
   /Users/you/.local/share/orca-terminal-backend/bin/zsh
   ```

   Тот же путь печатает команда **Terminal Backend: Set Up Default Shell**.
2. Откройте **Settings → Terminal → Terminal shell**, выберите **Custom shell** и введите этот
   путь в поле **Custom shell executable**. **Shell arguments** оставьте как есть.
3. Откройте в Orca новый терминал. Шаг **Default shell** в панели станет зелёным, как только
   Orca запустит лаунчер.

Лаунчер — короткий shell-скрипт. Для терминала, который остаётся в Orca, или когда Rex и tmux
недоступны, он сразу запускает вашу настоящую оболочку (`/bin/zsh`, `/bin/bash`…), поэтому его
можно не убирать при любых настройках плагина. С **Run in the backend: All terminals** в бэкенде
работает и каждый новый терминал.

## 5. Проверьте, что всё работает

1. Запустите агента в Orca (или откройте терминал, если выбрано **All terminals**).
2. В строке состояния написано **Rex** (или **tmux**). Подробности во всплывающей подсказке;
   то же самое показывает панель.
3. Загляните в бэкенд:
   - Rex: откройте Rex for Mac (команда **Terminal Backend: Open Rex**). В сессии `Orca ·
     <рабочая область>` по вкладке на каждый терминал Orca. В терминале сессии покажет `rex ls`.
   - tmux: `tmux ls` покажет сессии с именами `orca-…`.
4. Напечатайте что-нибудь в панели Orca и в Rex: это один и тот же терминал.

Если терминал открылся в Orca как обычно, смотрите [Если что-то не так](#если-что-то-не-так).

## Переход с tmux на Rex

Сама Orca tmux не использует, поэтому выключать в Orca нечего. Переносится ваше собственное
использование tmux.

### Если вы работали с этим плагином через tmux

1. Выберите **Terminal backend: Rex** (в панели, в настройках или командой **Terminal Backend:
   Run Terminals in Rex**).
2. Новые терминалы откроются в Rex. Уже открытые останутся в tmux, пока вы их не закроете.
3. Перенести сессии tmux в Rex нельзя. Завершите то, что в них работает, и удалите их:

   ```sh
   tmux ls                         # сессии из Orca называются orca-…
   tmux kill-session -t orca-1a2b3c4d5e
   ```

### Если вы сами запускали tmux в терминалах Orca

Часто tmux подключается из `~/.zshrc` или `~/.bashrc`, например `tmux new -A -s main`. В терминале
бэкенда это поместит tmux внутрь Rex. Уберите автозапуск или пропускайте его в Rex:

```sh
# ~/.zshrc: подключаться к tmux только вне Rex и tmux
if [ -z "$REX_BLOCK" ] && [ -z "$TMUX" ]; then
  tmux new -A -s main
fi
```

Сам плагин никогда не запускает Rex внутри tmux или Rex: если задана `$TMUX` или `$REX_BLOCK`,
лаунчер сразу запускает вашу оболочку.

### Привычные команды tmux в Rex

| tmux | Rex |
| --- | --- |
| `tmux ls` | `rex ls` |
| `tmux new -s work` | `rex new work` |
| `tmux attach -t work` | Открыть сессию в Rex for Mac или Rex for iPhone |
| `tmux kill-session -t work` | `rex kill work` |
| `tmux split-window -h` | `rex split` (`--split=below` — разделить по вертикали) |
| `tmux send-keys -t work 'make' Enter` | `rex send -s work 'make' && rex send-key -s work enter` |
| `tmux capture-pane -p` | `rex capture` |
| tmux-resurrect | Встроено: перезапущенный сервер Rex восстанавливает сессии, вкладки и панели |

У Rex for Mac свои сочетания клавиш. Чтобы сохранить префикс как в tmux, добавьте привязки в
`~/.config/rex/init.lua`:

```lua
rex.bind("ctrl+b>c", "client.tab.new")
rex.bind("ctrl+b>n", "client.tab.next")
rex.bind("ctrl+b>p", "client.tab.previous")
rex.bind("ctrl+b>shift+5", "pane.split", { direction = "right" })
rex.bind("ctrl+b>shift+'", "pane.split", { direction = "down" })
rex.bind("ctrl+b>z", "pane.zoom")
rex.bind("ctrl+b>x", "pane.close")
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })
```

Эти сочетания работают в Rex for Mac. В панели Orca клавиши, как обычно, получают Orca и
программа.

## Каждый день

- **Закрыли панель**: при **Close it too** её вкладка Rex или сессия tmux завершается. При **Keep
  it running** продолжает работать; откройте её в Rex или через `tmux attach`.
- **Убрать оставленные терминалы**: команда **Terminal Backend: Close Rex Terminals Left by Closed
  Panes** закрывает вкладки Rex из Orca, которые больше не показывает ни одна панель.
- **Панель, которую Orca открыла снова** (например, после перезапуска), подключается к той же
  вкладке Rex или сессии tmux, если та ещё работает.
- **Состояние**: команда **Terminal Backend: Show Status** печатает бэкенд, найденные пути и
  используется ли лаунчер.
- **SSH-области** запускают терминалы на удалённой машине; плагин их не трогает.

## Если что-то не так

**Пункт в строке состояния жёлтый или терминалы открываются в Orca как обычно.** Наведите на пункт
или откройте панель: там написано почему. Чаще всего:

- *Rex not found*: установите Rex for Mac или укажите путь к `rex` в **rex command**.
- *Rex is older than this plugin supports*: обновите Rex (нужен 1.0 или новее).
- *tmux not found*: установите tmux или укажите **tmux command**.

**Сервер Rex не запущен.** Первый терминал запустит его сам (`rex server start`). Если не
получится, терминал откроется в Orca с короткой пометкой. Проверьте `rex server status`
в терминале.

**Возобновлённые агенты открываются в терминале Orca.** Лаунчер ещё не стал оболочкой Orca по
умолчанию: смотрите шаг 4. Шаг **Default shell** в панели показывает, запускала ли его Orca.

**Агент виден в Rex дважды, или tmux оказался внутри Rex.** Файл запуска оболочки сам подключает
tmux или запускает Rex. Добавьте проверку, как в разделе
[Если вы сами запускали tmux](#если-вы-сами-запускали-tmux-в-терминалах-orca).

**Что-то другое.** Включите журнал моста, повторите проблему в новом терминале и приложите журнал
к сообщению об ошибке на <https://github.com/Sergei-Popov/orca-terminal-backend/issues>:

```sh
touch ~/.local/share/orca-terminal-backend/debug.log      # включить
cat ~/.local/share/orca-terminal-backend/debug.log        # прочитать
rm ~/.local/share/orca-terminal-backend/debug.log         # выключить
```

## Как отключить

- **На время**: выберите **Terminal backend: Orca (built-in)**. Лаунчер, если он задан, тогда сразу
  запускает вашу оболочку.
- **Полностью**:
  1. В **Settings → Terminal → Terminal shell** снова выберите **System shell**.
  2. Удалите плагин в **Settings → Plugins**.
  3. Удалите папку `~/.local/share/orca-terminal-backend`.
  4. Удалите сессии Orca, оставшиеся в бэкенде: `rex kill "Orca · <рабочая область>"` для каждого
     имени из `rex ls` или `tmux kill-session -t orca-…`.

Шаг 1 — раньше шага 3: удалённый лаунчер не сможет запустить оболочку.
