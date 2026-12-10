// The Terminal Backend panel: the backend settings, the setup steps with this computer's state
// next to each, and the setup guide, in English or Russian.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Code,
  Collapsible,
  env,
  Heading,
  IconButton,
  Link,
  List,
  ListItem,
  Markdown,
  plugin,
  read,
  Row,
  Select,
  set,
  shell,
  Spinner,
  Stack,
  Text,
  update,
  type PanelContext
} from 'orca'
import { copyFor, type Copy } from './i18n'
import type { SetupChange, SetupState } from './protocol'

const REX_SITE = 'https://www.superlogical.com/rex'

const setupState = atom<SetupState | null>(null)
const failure = atom<string | null>(null)
const busy = atom(false)
/** Which guide sections are open, by index; kept across reloads of the panel. */
const openSections = atom<number[]>('guide.open', [], { persist: 'plugin' })

function strings(): Copy {
  return copyFor(env.locale)
}

function show(next: SetupState): void {
  set(setupState, next)
  set(failure, null)
}

function fail(error: unknown): void {
  set(failure, error instanceof Error ? error.message : String(error))
}

async function load(): Promise<void> {
  set(busy, true)
  try {
    show(await plugin.request('setup.state'))
  } catch (error) {
    fail(error)
  } finally {
    set(busy, false)
  }
}

async function change(fields: SetupChange): Promise<void> {
  set(busy, true)
  try {
    show(await plugin.request('setup.change', fields))
  } catch (error) {
    fail(error)
  } finally {
    set(busy, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('setup.changed', show))
  void load()
}

type Tone = 'neutral' | 'success' | 'warning'

function badge(s: SetupState, t: Copy): { tone: Tone; text: string } {
  if (s.backend === 'orca' || !s.supported) return { tone: 'neutral', text: t.badge.off }
  return s.active ? { tone: 'success', text: t.badge.active } : { tone: 'warning', text: t.badge.attention }
}

function summary(s: SetupState, t: Copy) {
  const name = t.backends[s.backend]
  if (!s.supported) {
    return (
      <Callout tone="warning" icon="warning" title={t.heading.unsupported}>
        {t.unsupported}
      </Callout>
    )
  }
  if (s.backend === 'orca') {
    return (
      <Callout tone="neutral" icon="info" title={t.heading.off}>
        {t.summary.orca}
      </Callout>
    )
  }
  if (!s.active) {
    return (
      <Callout tone="warning" icon="warning" title={t.heading.attention}>
        {t.summary.missing(name)}
      </Callout>
    )
  }
  return (
    <Callout tone="success" icon="check" title={t.heading.active}>
      {s.scope === 'all' && s.launcher.used ? t.summary.activeAll(name) : t.summary.active(name)}
    </Callout>
  )
}

function settingsCard(s: SetupState, t: Copy, disabled: boolean) {
  const options = <K extends string>(labels: Record<K, string>) =>
    (Object.keys(labels) as K[]).map((value) => ({ value, label: labels[value] }))
  return (
    <Card title={t.settings}>
      <Stack gap="sm">
        <Select
          label={t.backend}
          value={s.backend}
          options={options(t.backends)}
          disabled={disabled}
          onChange={(value) => void change({ backend: value as SetupState['backend'] })}
        />
        <Select
          label={t.scope}
          value={s.scope}
          options={options(t.scopes)}
          disabled={disabled || s.backend === 'orca'}
          onChange={(value) => void change({ scope: value as SetupState['scope'] })}
        />
        <Select
          label={t.onClose}
          value={s.onClose}
          options={options(t.onCloses)}
          disabled={disabled || s.backend === 'orca'}
          onChange={(value) => void change({ onClose: value as SetupState['onClose'] })}
        />
        <Text muted size="sm">
          {t.settingsNote}
        </Text>
      </Stack>
    </Card>
  )
}

function installStep(s: SetupState, t: Copy) {
  if (s.backend === 'tmux') {
    return s.tmux.path ? (
      <ListItem icon="check" title={t.step.tmuxFound} description={s.tmux.path} />
    ) : (
      <ListItem icon="warning" title={t.step.tmuxMissing} description={t.step.tmuxMissingText} />
    )
  }
  if (s.rex.tooOld) {
    return (
      <ListItem icon="warning" title={t.step.rexOld(s.rex.version)} description={t.step.rexOldText}>
        <Row>
          <Button size="sm" icon="open-external" onPress={() => void shell.openExternal(REX_SITE)}>
            {t.step.getRex}
          </Button>
        </Row>
      </ListItem>
    )
  }
  if (s.rex.path) return <ListItem icon="check" title={t.step.rexFound(s.rex.version)} description={s.rex.path} />
  return (
    <ListItem
      icon="warning"
      title={t.step.rexMissing}
      description={s.platform === 'darwin' ? t.step.rexMissingMac : t.step.rexMissingLinux}
    >
      <Row>
        <Button size="sm" icon="open-external" onPress={() => void shell.openExternal(REX_SITE)}>
          {t.step.getRex}
        </Button>
      </Row>
    </ListItem>
  )
}

function shellStep(s: SetupState, t: Copy) {
  if (s.launcher.used) return <ListItem icon="check" title={t.step.shellDone} description={t.step.shellDoneText} />
  return (
    <ListItem icon="next" title={t.step.shellTodo} description={t.step.shellTodoText}>
      <Stack gap="xs">
        {t.step.shellSteps.map((line, index) => (
          <Text size="sm">{`${index + 1}. ${line}`}</Text>
        ))}
        <Code block>{s.launcher.path}</Code>
        <Text muted size="sm">
          {t.step.shellAfter}
        </Text>
      </Stack>
    </ListItem>
  )
}

function stepsCard(s: SetupState, t: Copy) {
  if (!s.supported || s.backend === 'orca') return null
  const rex = s.backend === 'rex'
  return (
    <Card title={t.steps}>
      <List label={t.steps}>
        {installStep(s, t)}
        {rex && s.rex.path && !s.rex.tooOld ? (
          <ListItem
            icon={s.rex.serverUp ? 'check' : 'info'}
            title={s.rex.serverUp ? t.step.serverUp : t.step.serverDown}
            description={t.step.serverText}
          />
        ) : null}
        {shellStep(s, t)}
        {s.active ? (
          <ListItem icon="play" title={t.step.tryIt} description={rex ? t.step.tryRex : t.step.tryTmux}>
            {rex && s.platform === 'darwin' ? (
              <Row>
                <Button size="sm" icon="terminal" onPress={() => void plugin.request('setup.openRex').catch(fail)}>
                  {t.step.openRex}
                </Button>
              </Row>
            ) : null}
          </ListItem>
        ) : null}
      </List>
    </Card>
  )
}

function guide(t: Copy) {
  return (
    <Stack gap="xs">
      <Heading level={3}>{t.guideTitle}</Heading>
      {t.guide.map((section, index) => (
        <Collapsible
          title={section.title}
          open={read(openSections).includes(index)}
          onChange={(open) =>
            update(openSections, (list) => (open ? [...list.filter((i) => i !== index), index] : list.filter((i) => i !== index)))
          }
        >
          <Markdown content={section.body} />
        </Collapsible>
      ))}
      <Text size="sm">
        <Link href={t.guideUrl}>{t.fullGuide}</Link>
      </Text>
    </Stack>
  )
}

export default function Panel() {
  const t = strings()
  const s = read(setupState)
  const error = read(failure)
  const working = read(busy)
  const status = s ? badge(s, t) : null
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Row gap="sm" align="center">
          <Heading level={2}>{t.title}</Heading>
          {status ? <Badge tone={status.tone}>{status.text}</Badge> : null}
        </Row>
        <IconButton icon="refresh" label={t.refresh} disabled={working} onPress={() => void load()} />
      </Row>
      {error ? (
        <Callout tone="danger" icon="error" title={t.failed}>
          {error}
        </Callout>
      ) : null}
      {s ? (
        <Stack gap="md">
          {summary(s, t)}
          {s.supported ? settingsCard(s, t, working) : null}
          {stepsCard(s, t)}
        </Stack>
      ) : error ? null : (
        <Spinner label={t.loading} />
      )}
      {guide(t)}
    </Stack>
  )
}
