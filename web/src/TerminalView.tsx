import { useEffect, useRef, useState } from 'react'
import { Button, Input } from 'antd'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'

interface Props {
  name: string
  onStatus?: (status: string) => void
  onConnection?: (state: 'connecting' | 'open' | 'closed') => void
}

const SEARCH_OPTIONS = {
  decorations: {
    matchBackground: '#4c8dff55',
    activeMatchBackground: '#f5a52488',
    matchOverviewRuler: '#4c8dff',
    activeMatchColorOverviewRuler: '#f5a524',
  },
}

function base64ToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export default function TerminalView({ name, onStatus, onConnection }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [atBottom, setAtBottom] = useState(true)
  const searchOpenRef = useRef(false)
  searchOpenRef.current = searchOpen

  const find = (direction: 'next' | 'prev') => {
    const addon = searchRef.current
    if (!addon || !searchText) return
    if (direction === 'next') addon.findNext(searchText, SEARCH_OPTIONS)
    else addon.findPrevious(searchText, SEARCH_OPTIONS)
  }

  const closeSearch = () => {
    setSearchOpen(false)
    searchRef.current?.clearDecorations()
    termRef.current?.focus()
  }

  useEffect(() => {
    const element = containerRef.current
    if (!element) return

    const term = new Terminal({
      cursorBlink: true,
      fontSize: window.matchMedia('(max-width: 767px)').matches ? 12 : 13,
      lineHeight: 1.15,
      scrollback: 5000,
      fontFamily: '"Cascadia Code", Consolas, "Courier New", monospace',
      theme: {
        background: '#0a0e14',
        foreground: '#c9d4e2',
        cursor: '#4c8dff',
        selectionBackground: '#264f78',
        black: '#0a0e14',
        red: '#f85149',
        green: '#3fb950',
        yellow: '#f5a524',
        blue: '#58a6ff',
        magenta: '#bc8cff',
        cyan: '#39c5cf',
        white: '#c9d4e2',
        brightBlack: '#6e7681',
        brightRed: '#ff7b72',
        brightGreen: '#56d364',
        brightYellow: '#e3b341',
        brightBlue: '#79c0ff',
        brightMagenta: '#d2a8ff',
        brightCyan: '#56d4dd',
        brightWhite: '#f0f6fc',
      },
    })

    const fit = new FitAddon()
    const search = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(search)
    term.loadAddon(
      new WebLinksAddon((_event, uri) => {
        window.open(uri, '_blank', 'noopener,noreferrer')
      }),
    )
    term.open(element)
    termRef.current = term
    searchRef.current = search

    // Ctrl/Cmd+F opens the in-terminal search instead of being sent to pty.
    term.attachCustomKeyEventHandler((event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        setSearchOpen(true)
        return false
      }
      if (event.key === 'Escape' && searchOpenRef.current) {
        setSearchOpen(false)
        search.clearDecorations()
        return false
      }
      return true
    })

    const scrollListener = term.onScroll(() => {
      const buffer = term.buffer.active
      setAtBottom(buffer.viewportY >= buffer.baseY)
    })

    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
    const url = `${protocol}://${location.host}/ws/session/${encodeURIComponent(name)}`
    const isTouch = window.matchMedia('(pointer: coarse)').matches

    let ws: WebSocket | null = null
    let retry = 0
    let disposed = false
    let fatal = false
    let reconnectTimer: number | undefined

    const send = (payload: unknown) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload))
    }

    const scheduleReconnect = () => {
      if (disposed || fatal) return
      retry = Math.min(retry + 1, 8)
      const delay = Math.min(400 * 2 ** (retry - 1), 5000)
      reconnectTimer = window.setTimeout(connect, delay)
    }

    function connect() {
      if (disposed) return
      onConnection?.('connecting')
      const socket = new WebSocket(url)
      ws = socket

      socket.onopen = () => {
        retry = 0
        onConnection?.('open')
        requestAnimationFrame(() => {
          try {
            fit.fit()
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(
                JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }),
              )
            }
          } catch {
            /* ignore */
          }
          // Focusing on a touch device pops the soft keyboard over the
          // terminal; only autofocus with a real pointer.
          if (!isTouch) term.focus()
        })
      }

      socket.onmessage = (event) => {
        let message: { type: string; data?: string; status?: string; error?: string }
        try {
          message = JSON.parse(event.data)
        } catch {
          return
        }
        if (message.type === 'snapshot' && message.data) {
          // A (re)connect replays the whole scrollback. Reset first so the
          // previous screen is not duplicated behind it.
          term.reset()
          // capture-pane emits bare LF; xterm treats LF as line-feed only, so a
          // screen dump written verbatim staircases to the right. Re-anchor
          // each captured line with CR.
          term.write(message.data.replace(/\r?\n/g, '\r\n'))
        } else if (message.type === 'output' && message.data) {
          term.write(base64ToBytes(message.data))
        } else if (message.type === 'status' && message.status) {
          onStatus?.(message.status)
        } else if (message.type === 'exit') {
          fatal = true
        } else if (message.type === 'error') {
          // A missing session is final; other errors are worth retrying.
          if (/not found/i.test(message.error ?? '')) fatal = true
        }
      }

      socket.onclose = () => {
        if (ws === socket) ws = null
        if (disposed) return
        if (fatal) {
          onConnection?.('closed')
          return
        }
        onConnection?.('connecting')
        scheduleReconnect()
      }
      socket.onerror = () => {
        /* onclose always follows; reconnection lives there */
      }
    }

    term.onData((data) => {
      send({ type: 'input', data: bytesToBase64(new TextEncoder().encode(data)) })
    })

    let resizeTimer: number | undefined
    const resize = () => {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        try {
          fit.fit()
          send({ type: 'resize', cols: term.cols, rows: term.rows })
        } catch {
          /* ignore */
        }
      }, 60)
    }

    const observer = new ResizeObserver(resize)
    observer.observe(element)
    window.addEventListener('resize', resize)
    requestAnimationFrame(() => {
      try {
        fit.fit()
      } catch {
        /* ignore */
      }
    })

    connect()

    return () => {
      disposed = true
      window.clearTimeout(reconnectTimer)
      observer.disconnect()
      scrollListener.dispose()
      window.removeEventListener('resize', resize)
      window.clearTimeout(resizeTimer)
      ws?.close()
      term.dispose()
      termRef.current = null
      searchRef.current = null
    }
  }, [name, onStatus, onConnection])

  return (
    <div className="terminal-wrap">
      <div ref={containerRef} className="terminal-host" />

      {searchOpen && (
        <div className="term-search">
          <Input
            size="small"
            autoFocus
            value={searchText}
            onChange={(event) => {
              setSearchText(event.target.value)
              if (event.target.value) {
                searchRef.current?.findNext(event.target.value, SEARCH_OPTIONS)
              }
            }}
            onPressEnter={() => find('next')}
            placeholder="在终端中查找…"
          />
          <Button size="small" onClick={() => find('prev')} aria-label="上一个">
            ↑
          </Button>
          <Button size="small" onClick={() => find('next')} aria-label="下一个">
            ↓
          </Button>
          <Button size="small" type="text" onClick={closeSearch} aria-label="关闭">
            ×
          </Button>
        </div>
      )}

      {!atBottom && (
        <Button
          size="small"
          className="term-jump"
          onClick={() => {
            termRef.current?.scrollToBottom()
            setAtBottom(true)
          }}
        >
          回到底部
        </Button>
      )}
    </div>
  )
}