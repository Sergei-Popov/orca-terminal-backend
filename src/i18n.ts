// The setup panel's text, in English and Russian (picked by Orca's UI language).

const GUIDE_URL = 'https://github.com/Sergei-Popov/orca-terminal-backend/blob/main/docs/setup.md'
const GUIDE_URL_RU = 'https://github.com/Sergei-Popov/orca-terminal-backend/blob/main/docs/setup.ru.md'

const en = {
  title: 'Terminal Backend',
  refresh: 'Refresh',
  loading: 'Checking this computer',
  failed: 'Could not read the plugin state',
  unsupported: "Terminal Backend runs on macOS and Linux. On Windows, terminals stay in Orca's built-in terminal.",
  badge: { active: 'Active', attention: 'Needs attention', off: 'Off' },
  heading: { active: 'Ready', attention: 'Not ready yet', off: 'Off', unsupported: 'Not supported here' },
  summary: {
    active: (backend: string) => `Agents you start run in ${backend}.`,
    activeAll: (backend: string) => `New terminals and agents run in ${backend}.`,
    orca: "Terminals use Orca's built-in terminal. Choose Rex or tmux to move them out.",
    missing: (backend: string) => `${backend} can't be used yet, so terminals open in Orca as usual.`
  },
  settings: 'Backend',
  backend: 'Terminal backend',
  backends: { rex: 'Rex', tmux: 'tmux', orca: 'Orca (built-in)' },
  scope: 'Run in the backend',
  scopes: { agents: 'Agent terminals', all: 'All terminals' },
  onClose: 'When an Orca terminal closes',
  onCloses: { close: 'Close it too', keep: 'Keep it running' },
  settingsNote: 'A change applies to terminals opened after it.',
  steps: 'Setup',
  step: {
    rexFound: (version: string | null) => (version ? `Rex ${version} is installed` : 'Rex is installed'),
    rexMissing: 'Install Rex',
    rexMissingMac: 'Install Rex for Mac into Applications, or set "rex command" in the plugin settings.',
    rexMissingLinux: 'Install the Rex server so rex is in /usr/bin, /usr/local/bin or ~/.local/bin, or set "rex command".',
    rexOld: (version: string | null) => `Rex ${version ?? ''} is too old`.replace('  ', ' '),
    rexOldText: 'This plugin needs Rex 1.0 or later. Update Rex.',
    getRex: 'Get Rex',
    serverUp: 'The Rex server is running',
    serverDown: 'The Rex server starts with the first terminal',
    serverText: 'Rex keeps your terminals running when their Orca pane closes.',
    tmuxFound: 'tmux is installed',
    tmuxMissing: 'Install tmux',
    tmuxMissingText: 'Install tmux (brew install tmux), or set "tmux command" in the plugin settings.',
    shellDone: "Orca's default shell is the launcher",
    shellDoneText: 'Agents Orca resumes after a restart run in the backend too.',
    shellTodo: "Set Orca's default shell to the launcher",
    shellTodoText:
      'So that agents Orca resumes, and every terminal with "All terminals", run in the backend too. Plugins can\'t change this setting, so do it once:',
    shellSteps: [
      'Open Settings → Terminal → Terminal shell.',
      'Choose Custom shell.',
      'Enter this path in Custom shell executable:'
    ],
    shellAfter: 'Then open a new terminal. This step turns green once Orca starts the launcher.',
    tryIt: 'Start an agent in Orca',
    tryRex: 'It opens in Rex too: the session "Orca · <workspace>" has a tab per Orca terminal.',
    tryTmux: 'tmux ls lists its session, named orca-….',
    openRex: 'Open Rex'
  },
  guideTitle: 'Guide',
  fullGuide: 'Full setup guide',
  guideUrl: GUIDE_URL,
  guide: [
    {
      title: 'Move from tmux to Rex',
      body: `Orca itself doesn't use tmux, so there is nothing in Orca to switch off. What moves is your own tmux use.

**If you used this plugin with tmux:** choose **Rex** above. New terminals open in Rex; open ones stay in tmux until you close them. tmux sessions can't be moved into Rex, so finish what runs in them and remove them:

\`\`\`sh
tmux ls                         # sessions from Orca are named orca-…
tmux kill-session -t orca-1a2b3c4d5e
\`\`\`

**If your shell attaches to tmux by itself** (\`tmux new -A -s main\` in \`~/.zshrc\`), skip that in Rex:

\`\`\`sh
if [ -z "$REX_BLOCK" ] && [ -z "$TMUX" ]; then
  tmux new -A -s main
fi
\`\`\``
    },
    {
      title: 'tmux commands in Rex',
      body: `| tmux | Rex |
| --- | --- |
| \`tmux ls\` | \`rex ls\` |
| \`tmux new -s work\` | \`rex new work\` |
| \`tmux attach -t work\` | open it in Rex for Mac or iPhone |
| \`tmux kill-session -t work\` | \`rex kill work\` |
| \`tmux split-window -h\` | \`rex split\` |
| \`tmux capture-pane -p\` | \`rex capture\` |
| tmux-resurrect | built in: Rex restores sessions after a restart |

A tmux-style prefix in Rex for Mac goes in \`~/.config/rex/init.lua\`:

\`\`\`lua
rex.bind("ctrl+b>c", "client.tab.new")
rex.bind("ctrl+b>shift+5", "pane.split", { direction = "right" })
rex.bind("ctrl+b>z", "pane.zoom")
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })
\`\`\``
    },
    {
      title: 'Everyday use',
      body: `- **Close a pane:** with *Close it too* its Rex tab or tmux session ends; with *Keep it running* it goes on, to open in Rex or with \`tmux attach\`.
- **Clean up:** the command **Terminal Backend: Close Rex Terminals Left by Closed Panes** closes Rex tabs that no pane shows.
- **Reopened panes** reattach to their Rex tab or tmux session while it runs.
- **Status:** the status bar item, or **Terminal Backend: Show Status**.
- **SSH workspaces** run their terminals on the remote host; the plugin leaves them alone.`
    },
    {
      title: 'Troubleshooting',
      body: `- **Terminals open in Orca as usual:** the setup steps above say what is missing.
- **The Rex server won't start:** run \`rex server status\` in a terminal.
- **Resumed agents open in Orca:** set Orca's default shell to the launcher (step above).
- **tmux inside Rex:** a shell startup file attaches to tmux; guard it as in *Move from tmux to Rex*.
- **A log for a bug report:** \`touch ~/.local/share/orca-terminal-backend/debug.log\`, reproduce it in a new terminal, then attach that file. Delete it to stop logging.`
    },
    {
      title: 'Turn it off',
      body: `- **For a while:** choose **Orca (built-in)** above. The launcher then starts your shell directly.
- **Completely:** choose **System shell** in Settings → Terminal → Terminal shell, uninstall the plugin, then delete \`~/.local/share/orca-terminal-backend\`. Change the shell first: a deleted launcher can't start one.`
    }
  ]
}

export type Copy = typeof en

const ru: Copy = {
  title: 'Terminal Backend',
  refresh: 'Обновить',
  loading: 'Проверяем компьютер',
  failed: 'Не удалось прочитать состояние плагина',
  unsupported: 'Terminal Backend работает в macOS и Linux. В Windows терминалы остаются во встроенном терминале Orca.',
  badge: { active: 'Работает', attention: 'Нужно внимание', off: 'Выключен' },
  heading: { active: 'Готово', attention: 'Пока не готово', off: 'Выключено', unsupported: 'Здесь не работает' },
  summary: {
    active: (backend: string) => `Агенты, которых вы запускаете, работают в ${backend}.`,
    activeAll: (backend: string) => `Новые терминалы и агенты работают в ${backend}.`,
    orca: 'Терминалы работают во встроенном терминале Orca. Выберите Rex или tmux, чтобы перенести их.',
    missing: (backend: string) => `${backend} пока недоступен, поэтому терминалы открываются в Orca как обычно.`
  },
  settings: 'Бэкенд',
  backend: 'Бэкенд терминалов',
  backends: { rex: 'Rex', tmux: 'tmux', orca: 'Orca (встроенный)' },
  scope: 'Что запускать в бэкенде',
  scopes: { agents: 'Терминалы агентов', all: 'Все терминалы' },
  onClose: 'Когда терминал Orca закрывается',
  onCloses: { close: 'Закрыть и его', keep: 'Оставить работать' },
  settingsNote: 'Изменения действуют на терминалы, открытые после них.',
  steps: 'Настройка',
  step: {
    rexFound: (version: string | null) => (version ? `Rex ${version} установлен` : 'Rex установлен'),
    rexMissing: 'Установите Rex',
    rexMissingMac: 'Установите Rex for Mac в «Программы» или укажите «rex command» в настройках плагина.',
    rexMissingLinux: 'Установите сервер Rex, чтобы rex был в /usr/bin, /usr/local/bin или ~/.local/bin, или укажите «rex command».',
    rexOld: (version: string | null) => `Rex ${version ?? ''} слишком старый`.replace('  ', ' '),
    rexOldText: 'Плагину нужен Rex 1.0 или новее. Обновите Rex.',
    getRex: 'Скачать Rex',
    serverUp: 'Сервер Rex работает',
    serverDown: 'Сервер Rex запустится с первым терминалом',
    serverText: 'Rex продолжает выполнять терминалы, когда их панель в Orca закрыта.',
    tmuxFound: 'tmux установлен',
    tmuxMissing: 'Установите tmux',
    tmuxMissingText: 'Установите tmux (brew install tmux) или укажите «tmux command» в настройках плагина.',
    shellDone: 'Оболочка Orca по умолчанию — лаунчер',
    shellDoneText: 'Агенты, которых Orca возобновляет после перезапуска, тоже работают в бэкенде.',
    shellTodo: 'Сделайте лаунчер оболочкой Orca по умолчанию',
    shellTodoText:
      'Чтобы в бэкенде работали и агенты, которых Orca возобновляет, и все терминалы при «Все терминалы». Плагины не могут менять эту настройку, поэтому сделайте это один раз:',
    shellSteps: [
      'Откройте Settings → Terminal → Terminal shell.',
      'Выберите Custom shell.',
      'Введите этот путь в Custom shell executable:'
    ],
    shellAfter: 'Затем откройте новый терминал. Шаг станет зелёным, как только Orca запустит лаунчер.',
    tryIt: 'Запустите агента в Orca',
    tryRex: 'Он откроется и в Rex: в сессии «Orca · <рабочая область>» по вкладке на каждый терминал Orca.',
    tryTmux: 'tmux ls покажет его сессию с именем orca-….',
    openRex: 'Открыть Rex'
  },
  guideTitle: 'Инструкция',
  fullGuide: 'Полная инструкция по настройке',
  guideUrl: GUIDE_URL_RU,
  guide: [
    {
      title: 'Переход с tmux на Rex',
      body: `Сама Orca tmux не использует, поэтому выключать в Orca нечего. Переносится ваше собственное использование tmux.

**Если вы работали с этим плагином через tmux:** выберите выше **Rex**. Новые терминалы откроются в Rex, открытые останутся в tmux, пока вы их не закроете. Перенести сессии tmux в Rex нельзя: завершите то, что в них работает, и удалите их:

\`\`\`sh
tmux ls                         # сессии из Orca называются orca-…
tmux kill-session -t orca-1a2b3c4d5e
\`\`\`

**Если оболочка сама подключает tmux** (\`tmux new -A -s main\` в \`~/.zshrc\`), пропускайте это в Rex:

\`\`\`sh
if [ -z "$REX_BLOCK" ] && [ -z "$TMUX" ]; then
  tmux new -A -s main
fi
\`\`\``
    },
    {
      title: 'Команды tmux в Rex',
      body: `| tmux | Rex |
| --- | --- |
| \`tmux ls\` | \`rex ls\` |
| \`tmux new -s work\` | \`rex new work\` |
| \`tmux attach -t work\` | открыть в Rex for Mac или iPhone |
| \`tmux kill-session -t work\` | \`rex kill work\` |
| \`tmux split-window -h\` | \`rex split\` |
| \`tmux capture-pane -p\` | \`rex capture\` |
| tmux-resurrect | встроено: Rex восстанавливает сессии после перезапуска |

Префикс как в tmux для Rex for Mac задаётся в \`~/.config/rex/init.lua\`:

\`\`\`lua
rex.bind("ctrl+b>c", "client.tab.new")
rex.bind("ctrl+b>shift+5", "pane.split", { direction = "right" })
rex.bind("ctrl+b>z", "pane.zoom")
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })
\`\`\``
    },
    {
      title: 'Каждый день',
      body: `- **Закрыли панель:** при *Закрыть и его* её вкладка Rex или сессия tmux завершается; при *Оставить работать* продолжает работать, её можно открыть в Rex или через \`tmux attach\`.
- **Уборка:** команда **Terminal Backend: Close Rex Terminals Left by Closed Panes** закрывает вкладки Rex, которые не показывает ни одна панель.
- **Открытые снова панели** подключаются к своей вкладке Rex или сессии tmux, пока та работает.
- **Состояние:** пункт в строке состояния или команда **Terminal Backend: Show Status**.
- **SSH-области** запускают терминалы на удалённой машине; плагин их не трогает.`
    },
    {
      title: 'Если что-то не так',
      body: `- **Терминалы открываются в Orca как обычно:** шаги настройки выше показывают, чего не хватает.
- **Сервер Rex не запускается:** выполните \`rex server status\` в терминале.
- **Возобновлённые агенты открываются в Orca:** сделайте лаунчер оболочкой Orca по умолчанию (шаг выше).
- **tmux внутри Rex:** файл запуска оболочки подключает tmux; добавьте проверку, как в разделе *Переход с tmux на Rex*.
- **Журнал для сообщения об ошибке:** \`touch ~/.local/share/orca-terminal-backend/debug.log\`, повторите проблему в новом терминале и приложите этот файл. Удалите его, чтобы выключить журнал.`
    },
    {
      title: 'Как отключить',
      body: `- **На время:** выберите выше **Orca (встроенный)**. Лаунчер тогда сразу запускает вашу оболочку.
- **Полностью:** выберите **System shell** в Settings → Terminal → Terminal shell, удалите плагин, затем удалите папку \`~/.local/share/orca-terminal-backend\`. Сначала оболочку: удалённый лаунчер не сможет её запустить.`
    }
  ]
}

/** The copy for Orca's UI language (`env.locale`). */
export function copyFor(locale: string): Copy {
  return locale.toLowerCase().split('-')[0] === 'ru' ? ru : en
}
