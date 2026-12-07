import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  App as AntApp,
  Badge,
  Button,
  Drawer,
  Empty,
  Grid,
  Input,
  Layout,
  Modal,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
} from 'antd'
import { Conversations, Sender, Welcome } from '@ant-design/x'
import { Command } from 'cmdk'
import {
  BellOutlined,
  CloseOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  MenuOutlined,
  PlusOutlined,
  PushpinOutlined,
  ReloadOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { AgentIcon } from './AgentIcon'
import {
  createSession,
  getDirs,
  getHealth,
  getSessions,
  killSession,
  sendInput,
  sendKey,
} from './api'
import type { DirListing } from './api'
import type { Health, Session, SessionStatus } from './types'
import TerminalView from './TerminalView'

const { Header, Content, Sider } = Layout
const { Text } = Typography
const { useBreakpoint } = Grid

const STATUS: Record<SessionStatus, { label: string; color: string }> = {
  waiting: { label: '等待输入', color: 'orange' },
  running: { label: '运行中', color: 'blue' },
  idle: { label: '空闲', color: 'green' },
  done: { label: '完成', color: 'default' },
  error: { label: '错误', color: 'red' },
  unknown: { label: '未知', color: 'default' },
}

const KEYS: Array<[string, string]> = [
  ['Escape', 'Esc'],
  ['Up', '↑'],
  ['Down', '↓'],
  ['Tab', 'Tab'],
  ['Enter', 'Enter'],
  ['C-c', 'Ctrl-C'],
]

const STATUS_ORDER: Record<SessionStatus, number> = {
  waiting: 0,
  error: 1,
  running: 2,
  idle: 3,
  unknown: 4,
  done: 5,
}

const GROUP_ORDER: Record<string, number> = {
  置顶: 0,
  等待输入: 1,
  错误: 2,
  运行中: 3,
  空闲: 4,
  未知: 5,
  完成: 6,
}

function shortPath(value?: string | null) {
  if (!value) return ''
  const parts = value.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? value
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return minutes > 0 ? `${minutes}m${String(rest).padStart(2, '0')}s` : `${rest}s`
}

export default function App() {
  const { message, modal } = AntApp.useApp()
  const screens = useBreakpoint()
  // useBreakpoint() is {} on the first paint; treat that as desktop so the
  // layout does not flash the mobile header on a wide screen.
  const isMobile = screens.md === false
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [sessions, setSessions] = useState<Session[]>([])
  const [health, setHealth] = useState<Health | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('session'),
  )
  const [filter, setFilter] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  const [agent, setAgent] = useState('claude')
  const [args, setArgs] = useState('')
  const [cwd, setCwd] = useState('')
  const [creating, setCreating] = useState(false)
  const [cwdOpen, setCwdOpen] = useState(false)
  const [fsInput, setFsInput] = useState('')
  const [fsListing, setFsListing] = useState<DirListing | null>(null)
  const [fsLoading, setFsLoading] = useState(false)
  const [liveStatus, setLiveStatus] = useState<SessionStatus | null>(null)
  const [connection, setConnection] = useState<'connecting' | 'open' | 'closed'>('connecting')
  const [line, setLine] = useState('')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [pinned, setPinned] = useState<string[]>(() => {
    try {
      const raw =
        localStorage.getItem('cuwo.pinned') ?? localStorage.getItem('culver.pinned')
      return raw ? (JSON.parse(raw) as string[]) : []
    } catch {
      return []
    }
  })
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() =>
    typeof Notification === 'undefined' ? 'denied' : Notification.permission,
  )
  const busy = useRef(false)
  const prevStatuses = useRef<Record<string, SessionStatus>>({})
  const selectedRef = useRef<string | null>(selected)
  const selectRef = useRef<(name: string) => void>(() => {})
  const jumpRef = useRef<() => void>(() => {})
  selectedRef.current = selected

  const load = useCallback(async (silent = false) => {
    if (busy.current) return
    busy.current = true
    if (!silent) setLoading(true)
    try {
      const [sessionData, healthData] = await Promise.all([getSessions(), getHealth()])
      setSessions(sessionData.sessions)
      setHealth(healthData)
      // Surface "somebody is waiting for you" even when the tab is in the
      // background: the title is visible in the tab strip / taskbar.
      const waiting = sessionData.sessions.filter((session) => session.status === 'waiting').length
      document.title = waiting ? `(${waiting}) cuwo · 等待输入` : 'cuwo'

      // Notify only on a transition into "waiting", and never for the session
      // the user is already looking at.
      const previous = prevStatuses.current
      const becameWaiting = sessionData.sessions.filter(
        (session) =>
          session.status === 'waiting' &&
          previous[session.name] &&
          previous[session.name] !== 'waiting' &&
          session.name !== selectedRef.current,
      )
      if (notifPermission === 'granted') {
        for (const session of becameWaiting) {
          try {
            const notification = new Notification('cuwo · 等待输入', {
              body: session.name,
              tag: session.name,
            })
            notification.onclick = () => {
              window.focus()
              selectRef.current(session.name)
              notification.close()
            }
          } catch {
            /* notifications are best-effort */
          }
        }
      }
      prevStatuses.current = Object.fromEntries(
        sessionData.sessions.map((session) => [session.name, session.status]),
      )

      setSelected((current) => {
        if (current && sessionData.sessions.some((session) => session.name === current)) return current
        return sessionData.sessions[0]?.name ?? null
      })
    } catch (error) {
      if (!silent) message.error(`加载失败: ${(error as Error).message}`)
    } finally {
      busy.current = false
      setLoading(false)
    }
  }, [message, notifPermission])

  useEffect(() => {
    load()
    // Each tick shells out to psmux once per session; skip it while the tab is
    // hidden, then refresh immediately when the user comes back.
    const timer = window.setInterval(() => {
      if (!document.hidden) load(true)
    }, 2000)
    const onVisible = () => {
      if (!document.hidden) load(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  const selectedSession = useMemo(
    () => sessions.find((session) => session.name === selected) ?? null,
    [sessions, selected],
  )

  const status = liveStatus ?? selectedSession?.status ?? 'unknown'
  const statusMeta = STATUS[status] ?? STATUS.unknown

  useEffect(() => {
    if (status === 'running') {
      setRunStartedAt((start) => start ?? Date.now())
    } else {
      setRunStartedAt(null)
    }
  }, [status, selected])

  useEffect(() => {
    if (!runStartedAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [runStartedAt])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        setPaletteOpen((open) => !open)
      } else if (event.altKey && event.key.toLowerCase() === 'j') {
        event.preventDefault()
        event.stopPropagation()
        jumpRef.current()
      }
    }
    // Capture phase: xterm stops propagation for keys it forwards to the pty.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const filtered = useMemo(() => {
    const keyword = filter.trim().toLowerCase()
    if (!keyword) return sessions
    return sessions.filter((session) => session.name.toLowerCase().includes(keyword))
  }, [sessions, filter])

  const orderedSessions = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const pinnedA = pinned.includes(a.name) ? 0 : 1
      const pinnedB = pinned.includes(b.name) ? 0 : 1
      if (pinnedA !== pinnedB) return pinnedA - pinnedB
      const statusA = STATUS_ORDER[a.status] ?? 9
      const statusB = STATUS_ORDER[b.status] ?? 9
      if (statusA !== statusB) return statusA - statusB
      return a.name.localeCompare(b.name)
    })
  }, [filtered, pinned])

  const conversationItems = useMemo(
    () =>
      orderedSessions.map((session) => ({
        key: session.name,
        group: pinned.includes(session.name)
          ? '置顶'
          : (STATUS[session.status] ?? STATUS.unknown).label,
        icon: (
          <span className="agent-badge">
            <AgentIcon agent={session.agent} size={18} />
            <span className={`dot dot-${session.status}`} />
          </span>
        ),
        label: (
          <span className="conv-label">
            <span className="conv-name">{session.name}</span>
            <span className="conv-preview">
              {session.cwd ? <span className="conv-cwd">{shortPath(session.cwd)}</span> : null}
              {session.tail[session.tail.length - 1] ?? '(no output)'}
            </span>
          </span>
        ),
      })),
    [orderedSessions, pinned],
  )

  const handleStatus = useCallback((next: string) => {
    setLiveStatus(next as SessionStatus)
  }, [])

  const handleConnection = useCallback((state: 'connecting' | 'open' | 'closed') => {
    setConnection(state)
  }, [])

  const select = (name: string) => {
    setSelected(name)
    setLiveStatus(null)
    setLine('')
    setDrawerOpen(false)
    const url = new URL(window.location.href)
    url.searchParams.set('session', name)
    window.history.replaceState(null, '', url)
  }
  selectRef.current = select

  const togglePin = (name: string) => {
    setPinned((previous) => {
      const next = previous.includes(name)
        ? previous.filter((item) => item !== name)
        : [name, ...previous]
      localStorage.setItem('cuwo.pinned', JSON.stringify(next))
      return next
    })
  }

  const jumpToWaiting = () => {
    const waiting = sessions.filter((session) => session.status === 'waiting')
    if (waiting.length === 0) {
      message.info('当前没有等待输入的会话')
      return
    }
    const index = waiting.findIndex((session) => session.name === selected)
    const next = waiting[(index + 1) % waiting.length]
    select(next.name)
  }
  jumpRef.current = jumpToWaiting

  const onCreate = async () => {
    const command = agent.trim()
    if (!command) return
    setCreating(true)
    try {
      const { session } = await createSession(command, args.trim(), cwd.trim())
      message.success(`已创建 ${session.name}`)
      setArgs('')
      setNewOpen(false)
      await load()
      select(session.name)
    } catch (error) {
      message.error(`创建失败: ${(error as Error).message}`)
    } finally {
      setCreating(false)
    }
  }

  const browseDirs = async (dirPath?: string) => {
    setFsLoading(true)
    try {
      const listing = await getDirs(dirPath)
      setFsListing(listing)
      setFsInput(listing.path)
    } catch (error) {
      message.error(`目录读取失败: ${(error as Error).message}`)
    } finally {
      setFsLoading(false)
    }
  }

  const openDirPicker = () => {
    setCwdOpen(true)
    browseDirs(cwd.trim() || undefined)
  }

  const pickDir = () => {
    if (fsListing) setCwd(fsListing.path)
    setCwdOpen(false)
  }

  const onKill = (name: string) => {
    modal.confirm({
      title: '关闭会话',
      content: `确定关闭 ${name}？正在运行的 agent 会收到终止信号。`,
      okText: '关闭',
      cancelText: '取消',
      okButtonProps: { danger: true },
      async onOk() {
        await killSession(name)
        if (selected === name) {
          setSelected(null)
          setLiveStatus(null)
        }
        message.success('已关闭')
        await load()
      },
    })
  }

  const onKey = async (key: string) => {
    if (!selected) return
    try {
      await sendKey(selected, key)
    } catch (error) {
      message.error((error as Error).message)
    }
  }

  const onSendLine = async (value?: string) => {
    if (!selected) return
    const text = value ?? line
    try {
      if (text.trim()) {
        await sendInput(selected, text, true)
        setLine('')
      } else {
        await sendKey(selected, 'Enter')
      }
    } catch (error) {
      message.error((error as Error).message)
    }
  }

  const sidebarBody = (
    <>
      <div className="sidebar-brand">
        <div className="brand">
          <span className="brand-mark">cuwo</span>
          <span className="brand-sub">agent console</span>
        </div>
        <Button
          type="primary"
          block
          icon={<PlusOutlined />}
          onClick={() => setNewOpen(true)}
        >
          新建会话
        </Button>
      </div>

      <div className="sidebar-search">
        <Input
          allowClear
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="过滤会话…"
        />
      </div>

      <div className="session-list">
        {loading && sessions.length === 0 ? (
          <div className="center-small">
            <Spin />
          </div>
        ) : filtered.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={sessions.length === 0 ? '还没有会话' : '没有匹配的会话'}
          />
        ) : (
          <Conversations
            className="session-conversations"
            items={conversationItems}
            activeKey={selected ?? undefined}
            onActiveChange={(key) => select(String(key))}
            groupable={{
              sort: (a, b) => (GROUP_ORDER[a] ?? 99) - (GROUP_ORDER[b] ?? 99),
            }}
            menu={(item) => ({
              items: [
                {
                  key: 'pin',
                  label: pinned.includes(item.key) ? '取消置顶' : '置顶',
                  icon: <PushpinOutlined />,
                },
                {
                  key: 'kill',
                  label: '关闭会话',
                  icon: <CloseOutlined />,
                  danger: true,
                },
              ],
              onClick: ({ key, domEvent }) => {
                domEvent.stopPropagation()
                if (key === 'pin') togglePin(String(item.key))
                if (key === 'kill') onKill(String(item.key))
              },
            })}
          />
        )}
      </div>

      <div className="sidebar-footer">
        <Badge
          status={health ? 'success' : 'error'}
          text={health ? 'psmux 在线' : 'psmux 离线'}
        />
        {notifPermission === 'default' && typeof Notification !== 'undefined' && (
          <Button
            type="text"
            size="small"
            className="notify-button"
            icon={<BellOutlined />}
            onClick={async () => {
              const result = await Notification.requestPermission()
              setNotifPermission(result)
              if (result === 'granted') message.success('已开启等待提醒')
            }}
          >
            开启等待提醒
          </Button>
        )}
      </div>
    </>
  )

  return (
    <Layout className="app-shell">
      {isMobile ? (
        <Drawer
          placement="left"
          width={280}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          closable={false}
          styles={{ body: { padding: 0, background: '#000000' } }}
        >
          <div className="sidebar sidebar-drawer">{sidebarBody}</div>
        </Drawer>
      ) : (
        <Sider width={280} className="sidebar" theme="dark">
          {sidebarBody}
        </Sider>
      )}

      <Layout className="main">
        <Header className="chat-header">
          {isMobile && (
            <Button
              type="text"
              className="menu-button"
              icon={<MenuOutlined />}
              onClick={() => setDrawerOpen(true)}
              aria-label="会话列表"
            />
          )}
          <div className="chat-title">
            {selectedSession ? (
              <>
                <AgentIcon agent={selectedSession.agent} size={16} />
                <span className="mono session-title">{selectedSession.name}</span>
                <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
                <Badge
                  status={
                    connection === 'open'
                      ? 'success'
                      : connection === 'connecting'
                        ? 'processing'
                        : 'error'
                  }
                  text={
                    connection === 'open'
                      ? '实时'
                      : connection === 'connecting'
                        ? '连接中'
                        : '已断开'
                  }
                />
                {status === 'running' && runStartedAt && (
                  <Text type="secondary" className="elapsed">
                    {formatDuration(Math.max(0, Math.floor((now - runStartedAt) / 1000)))}
                  </Text>
                )}
              </>
            ) : (
              <span className="session-title">cuwo</span>
            )}
          </div>
          <Space className="header-actions">
            <Tooltip title="命令面板 (Ctrl+K)">
              <Button
                className="header-search"
                icon={<SearchOutlined />}
                onClick={() => setPaletteOpen(true)}
              />
            </Tooltip>
            <Tooltip title="刷新列表">
              <Button
                className="header-refresh"
                icon={<ReloadOutlined />}
                onClick={() => load()}
              />
            </Tooltip>
            {selectedSession && (
              <Tooltip title="发送 Ctrl-C">
                <Button
                  className="header-interrupt"
                  icon={<ThunderboltOutlined />}
                  onClick={() => onKey('C-c')}
                />
              </Tooltip>
            )}
            {selectedSession && (
              <Button
                danger
                className="header-close"
                icon={<CloseOutlined />}
                onClick={() => onKill(selectedSession.name)}
              >
                <span className="btn-label">关闭</span>
              </Button>
            )}
          </Space>
        </Header>

        <Content className="chat-body">
          {selectedSession ? (
            <TerminalView
              key={selectedSession.name}
              name={selectedSession.name}
              onStatus={handleStatus}
              onConnection={handleConnection}
            />
          ) : (
            <div className="welcome">
              <Welcome
                variant="borderless"
                icon={<span className="welcome-mark">cuwo</span>}
                title="选择一个会话开始"
                description={
                  <>
                    从左侧选择一个会话，或新建一个 agent。
                    <br />
                    终端画面来自 psmux，实时数据，不是 mock。
                  </>
                }
                extra={
                  <Space size={8} wrap className="welcome-actions">
                    <Button
                      type="primary"
                      icon={<AgentIcon agent="claude" size={16} />}
                      onClick={() => {
                        setAgent('claude')
                        setNewOpen(true)
                      }}
                    >
                      Claude 会话
                    </Button>
                    <Button
                      icon={<AgentIcon agent="codex" size={16} />}
                      onClick={() => {
                        setAgent('codex')
                        setNewOpen(true)
                      }}
                    >
                      Codex 会话
                    </Button>
                    <Button
                      icon={<AgentIcon agent="pi" size={16} />}
                      onClick={() => {
                        setAgent('pi')
                        setNewOpen(true)
                      }}
                    >
                      Pi 会话
                    </Button>
                    <Button onClick={() => setPaletteOpen(true)}>命令面板 ⌘K</Button>
                  </Space>
                }
              />
            </div>
          )}
        </Content>

        {selectedSession && (
          <div className="composer">
            <div className="composer-inner">
              <div className="composer-keys">
                <Space size={6} wrap>
                  {KEYS.map(([key, label]) => (
                    <Button key={key} size="small" onClick={() => onKey(key)}>
                      {label}
                    </Button>
                  ))}
                </Space>
                <Text type="secondary" className="composer-hint">
                  可直接在终端输入；这里适合中文 / 长文本
                </Text>
              </div>
              <Sender
                value={line}
                onChange={(value) => setLine(value)}
                onSubmit={(value) => onSendLine(value)}
                loading={status === 'running'}
                onCancel={() => onKey('C-c')}
                placeholder="给 agent 发消息…（Enter 发送，Shift+Enter 换行）"
              />
            </div>
          </div>
        )}
      </Layout>

      <Modal
        open={newOpen}
        title="新建会话"
        okText="创建"
        cancelText="取消"
        confirmLoading={creating}
        onOk={onCreate}
        onCancel={() => setNewOpen(false)}
        destroyOnClose
      >
        <Space direction="vertical" size="middle" className="new-form">
          <div className="agent-presets">
            {['claude', 'codex', 'pi'].map((name) => (
              <Button
                key={name}
                size="small"
                type={agent === name ? 'primary' : 'default'}
                icon={<AgentIcon agent={name} size={16} />}
                onClick={() => setAgent(name)}
              >
                {name}
              </Button>
            ))}
          </div>
          <div>
            <Text type="secondary">agent 命令</Text>
            <Input
              value={agent}
              onChange={(event) => setAgent(event.target.value)}
              onPressEnter={onCreate}
              placeholder="claude / codex / pi"
              autoFocus
            />
          </div>
          <div>
            <Text type="secondary">参数（可选）</Text>
            <Input
              value={args}
              onChange={(event) => setArgs(event.target.value)}
              onPressEnter={onCreate}
              placeholder="例如 --resume"
            />
          </div>
          <div>
            <Text type="secondary">工作目录</Text>
            <Space.Compact style={{ width: '100%' }}>
              <Input
                value={cwd}
                onChange={(event) => setCwd(event.target.value)}
                onPressEnter={onCreate}
                placeholder={`留空 = ${health?.cwd ?? '服务端当前目录'}`}
                allowClear
              />
              <Button icon={<FolderOpenOutlined />} onClick={openDirPicker}>
                选择
              </Button>
            </Space.Compact>
          </div>
        </Space>
      </Modal>

      <Modal
        open={cwdOpen}
        title="选择工作目录"
        okText="使用此目录"
        cancelText="取消"
        onOk={pickDir}
        onCancel={() => setCwdOpen(false)}
        width={560}
        destroyOnClose
      >
        <Space direction="vertical" size="small" style={{ width: '100%' }}>
          <Space.Compact style={{ width: '100%' }}>
            <Button
              disabled={!fsListing?.parent}
              onClick={() => fsListing?.parent && browseDirs(fsListing.parent)}
            >
              上一级
            </Button>
            <Input
              value={fsInput}
              onChange={(event) => setFsInput(event.target.value)}
              onPressEnter={() => browseDirs(fsInput)}
              placeholder="输入绝对路径后回车"
            />
            <Button onClick={() => browseDirs(fsInput)}>前往</Button>
          </Space.Compact>

          <div className="dir-list">
            {fsLoading ? (
              <div className="center-small">
                <Spin />
              </div>
            ) : fsListing && fsListing.dirs.length > 0 ? (
              fsListing.dirs.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  className="dir-item"
                  onClick={() => browseDirs(entry.path)}
                >
                  <FolderOutlined />
                  <span>{entry.name}</span>
                </button>
              ))
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="这个目录下没有子目录"
              />
            )}
          </div>

          <Text type="secondary" className="dir-hint">
            单击进入子目录，点「使用此目录」选中当前目录：
            {fsListing?.path}
          </Text>
        </Space>
      </Modal>

      <Command.Dialog
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        label="命令面板"
        className="cuwo-palette"
      >
        <Command.Input placeholder="搜索会话，或输入命令…" />
        <Command.List>
          <Command.Empty>没有匹配项</Command.Empty>

          <Command.Group heading="操作">
            <Command.Item
              onSelect={() => {
                setPaletteOpen(false)
                setNewOpen(true)
              }}
            >
              <PlusOutlined />
              <span>新建会话</span>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                setPaletteOpen(false)
                load()
              }}
            >
              <ReloadOutlined />
              <span>刷新列表</span>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                setPaletteOpen(false)
                jumpToWaiting()
              }}
            >
              <ThunderboltOutlined />
              <span>跳到下一个等待</span>
              <span className="palette-kbd">Alt J</span>
            </Command.Item>
            <Command.Item
              disabled={!selected}
              onSelect={() => {
                setPaletteOpen(false)
                onKey('C-c')
              }}
            >
              <CloseOutlined />
              <span>发送 Ctrl-C</span>
            </Command.Item>
            <Command.Item
              disabled={!selected}
              onSelect={() => {
                setPaletteOpen(false)
                if (selected) onKill(selected)
              }}
            >
              <CloseOutlined />
              <span>关闭当前会话</span>
            </Command.Item>
          </Command.Group>

          <Command.Group heading="会话">
            {orderedSessions.map((session) => (
              <Command.Item
                key={session.name}
                value={session.name}
                onSelect={() => {
                  select(session.name)
                  setPaletteOpen(false)
                }}
              >
                <AgentIcon agent={session.agent} size={16} />
                <span className="palette-session">{session.name}</span>
                <span className="palette-meta">
                  {STATUS[session.status]?.label ?? '未知'}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
        <div className="palette-footer">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Esc 关闭</span>
        </div>
      </Command.Dialog>
    </Layout>
  )
}