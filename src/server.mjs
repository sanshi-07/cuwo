/**
 * Thin HTTP control plane for psmux.
 *
 * It does exactly three things:
 *  - list sessions and capture their current screen (summary)
 *  - send literal text / special keys into a session (takeover)
 *  - create and kill sessions
 *
 * No PTY, no terminal emulator, no relay: psmux owns all of that.
 */
import http from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'

import {
  PSMUX_BIN,
  psmux,
  listSessions,
  listPanes,
  capturePane,
  sendText,
  sendKey,
  newSession,
  killSession,
  sessionExists,
} from './psmux.mjs'
import { detectStatus, tailLines, stripAnsi } from './status.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.join(__dirname, '..', 'dist')
const HOST = process.env.HOST || '127.0.0.1'
const PORT = Number(process.env.PORT || 8787)

const SAFE_NAME = /^[A-Za-z0-9._-]+$/
const SAFE_AGENT = /^[A-Za-z0-9._-]+$/
const SAFE_KEY = /^(Escape|Enter|Tab|Space|Backspace|Up|Down|Left|Right|Home|End|PageUp|PageDown|Delete|Insert|F([1-9]|1[0-2])|C-[a-zA-Z])$/

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
}

function sendJson(res, statusCode, value) {
  const body = JSON.stringify(value)
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 1_000_000) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

/** Accurate state reported by a program via OSC 7501, when available. */
async function reportedProgramStatus(session) {
  try {
    const { stdout } = await psmux(['list-windows', '-t', session, '-F', '#{window_ps_state}'])
    const value = stdout.trim().split(/\r?\n/)[0]?.trim()
    if (!value) return null
    return {
      idle: 'idle', working: 'running', blocked: 'waiting', done: 'done', error: 'error',
    }[value] ?? null
  } catch {
    return null
  }
}

function agentFromName(name) {
  // cuwo-claude-153012-42 / xx-claude-220233 (legacy prefix)
  const match = /^(?:cuwo|xx)-(.+?)-\d{6}(?:-\d{1,3}(?:-[a-z0-9]{3})?)?$/.exec(name)
  return match ? match[1] : null
}

async function summary(session) {
  const [panes, snapshot, reported] = await Promise.all([
    listPanes(session.name),
    capturePane(session.name),
    reportedProgramStatus(session.name),
  ])
  const heuristic = detectStatus(snapshot, panes)
  return {
    name: session.name,
    agent: agentFromName(session.name),
    windows: session.windows,
    status: reported ?? heuristic,
    heuristicStatus: heuristic,
    reportedStatus: reported,
    cwd: panes[0]?.cwd ?? null,
    panes,
    tail: tailLines(snapshot, 5),
    updatedAt: new Date().toISOString(),
  }
}

async function findSession(name) {
  const sessions = await listSessions()
  return sessions.find((session) => session.name === name) ?? null
}

function sessionName(agent) {
  const time = new Date().toTimeString().slice(0, 8).replaceAll(':', '')
  return `cuwo-${agent}-${time}`
}

async function createSession(agent, args, cwd) {
  const base = sessionName(agent)
  let name = base
  for (let i = 0; i < 5 && (await sessionExists(name)); i += 1) {
    name = `${base}-${Math.random().toString(36).slice(2, 5)}`
  }
  await newSession(name, cwd)
  // A dashboard started from inside another Claude Code session inherits
  // CLAUDECODE / CLAUDE_CODE_* into every pane. Strip them before launching
  // an agent so the pane gets a normal top-level CLI environment.
  const sanitize = `for v in $(env | grep -oE '^CLAUDE[A-Z0-9_]*'); do unset "$v"; done`
  const command = args ? `${agent} ${args}` : agent
  // Replace the pane shell with the agent: when the agent exits, the psmux
  // session ends immediately instead of leaving an idle shell behind.
  await sendText(name, `${sanitize}; exec ${command}`, true)
  return name
}

async function serveStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  const filePath = path.resolve(PUBLIC_DIR, relative)
  if (!filePath.startsWith(path.resolve(PUBLIC_DIR) + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403).end('forbidden')
    return
  }
  try {
    const data = await fs.readFile(filePath)
    const type = MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' })
    res.end(data)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found')
  }
}

// ─── live terminal over WebSocket ──────────────────────────────────────────

const wss = new WebSocketServer({ noServer: true })
const WS_OPEN = 1

/**
 * psmux control mode escapes each byte outside printable ASCII as \ooo.
 * Decode to raw bytes; the browser feeds them to xterm.js.
 */
function decodeControlOutput(value) {
  const bytes = []
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (char !== '\\') {
      bytes.push(char.charCodeAt(0) & 0xff)
      continue
    }
    const next = value[index + 1]
    if (next >= '0' && next <= '7') {
      bytes.push(parseInt(value.slice(index + 1, index + 4), 8) & 0xff)
      index += 3
    } else if (next === '\\') {
      bytes.push(0x5c)
      index += 1
    } else {
      bytes.push(0x5c)
    }
  }
  return Buffer.from(bytes)
}

const HISTORY_LINES = 1500

async function attachTerminal(ws, name) {
  // Never spawn control mode for a session that is gone: psmux would create a
  // fresh "default" session under that name instead of failing.
  if (!(await sessionExists(name))) {
    if (ws.readyState === WS_OPEN) {
      ws.send(JSON.stringify({ type: 'error', error: 'session not found' }))
    }
    ws.close()
    return
  }

  const [panes, snapshot] = await Promise.all([
    listPanes(name),
    capturePane(name, { escapes: true, history: HISTORY_LINES }),
  ])
  const paneId = panes[0]?.id ?? null
  if (ws.readyState === WS_OPEN) {
    ws.send(JSON.stringify({ type: 'snapshot', data: snapshot }))
  }

  const child = spawn(PSMUX_BIN, ['-CC'], {
    env: { ...process.env, PSMUX_SESSION_NAME: name },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  let stdoutBuffer = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk
    let newline
    while ((newline = stdoutBuffer.indexOf('\n')) >= 0) {
      const line = stdoutBuffer.slice(0, newline).replace(/\r$/, '')
      stdoutBuffer = stdoutBuffer.slice(newline + 1)

      // The control client is bound to one session, but a session may hold
      // several windows/panes. Only forward the pane this view is showing.
      const match = line.match(/^%output (%\d+) (.*)$/)
      if (match) {
        if (paneId && match[1] !== paneId) continue
        if (ws.readyState === WS_OPEN) {
          const data = decodeControlOutput(match[2]).toString('base64')
          ws.send(JSON.stringify({ type: 'output', data }))
        }
        continue
      }

      if (line.startsWith('%exit') || line.startsWith('%error')) {
        if (ws.readyState === WS_OPEN) {
          ws.send(JSON.stringify({ type: 'exit', error: line }))
        }
        ws.close()
        return
      }
    }
  })

  let pending = []
  let flushTimer = null

  const flush = () => {
    flushTimer = null
    if (pending.length === 0) return
    const bytes = pending
    pending = []
    const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0'))
    for (let index = 0; index < hex.length; index += 400) {
      psmux(['send-keys', '-t', name, '-H', ...hex.slice(index, index + 400)]).catch(() => {})
    }
  }

  ws.on('message', (raw) => {
    let message
    try {
      message = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (message.type === 'input' && typeof message.data === 'string') {
      pending.push(...Buffer.from(message.data, 'base64'))
      if (!flushTimer) flushTimer = setTimeout(flush, 15)
    } else if (message.type === 'resize') {
      const cols = Math.max(20, Math.min(400, Number(message.cols) || 100))
      const rows = Math.max(5, Math.min(200, Number(message.rows) || 30))
      psmux(['resize-window', '-t', name, '-x', String(cols), '-y', String(rows)]).catch(() => {})
    }
  })

  const cleanup = () => {
    if (flushTimer) clearTimeout(flushTimer)
    flush()
    child.kill()
  }

  ws.on('close', cleanup)
  ws.on('error', cleanup)
  child.on('error', () => {
    if (ws.readyState === WS_OPEN) {
      ws.send(JSON.stringify({ type: 'error', error: 'psmux control mode failed' }))
    }
  })
}

wss.on('connection', (ws, _request, name) => {
  attachTerminal(ws, name).catch((error) => {
    try {
      ws.send(JSON.stringify({ type: 'error', error: String(error?.message ?? error) }))
    } catch {
      /* ignore */
    }
    ws.close()
  })
})

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`)
  const pathname = decodeURIComponent(url.pathname)

  try {
    if (!pathname.startsWith('/api/')) {
      await serveStatic(res, pathname)
      return
    }

    const parts = pathname.split('/').filter(Boolean) // ['api', 'sessions', ...]

    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        psmux: PSMUX_BIN,
        platform: process.platform,
        cwd: process.cwd(),
        now: new Date().toISOString(),
      })
      return
    }

    // Read-only directory browser for the "new session" working-directory
    // picker. Returns directories only, never file contents.
    if (req.method === 'GET' && pathname === '/api/fs') {
      const requested = url.searchParams.get('path') || os.homedir()
      const dir = path.resolve(requested)
      try {
        const stat = await fs.stat(dir)
        if (!stat.isDirectory()) {
          sendJson(res, 400, { error: '不是目录' })
          return
        }
        const entries = await fs.readdir(dir, { withFileTypes: true })
        const dirs = entries
          .filter((entry) => entry.isDirectory())
          .map((entry) => ({ name: entry.name, path: path.join(dir, entry.name) }))
          .sort((a, b) => a.name.localeCompare(b.name))
        const parent = path.dirname(dir)
        sendJson(res, 200, {
          path: dir,
          parent: parent === dir ? null : parent,
          dirs,
        })
      } catch {
        sendJson(res, 400, { error: `目录不存在或不可读: ${requested}` })
      }
      return
    }

    if (req.method === 'GET' && pathname === '/api/sessions') {
      const sessions = await listSessions()
      const items = await Promise.all(sessions.map(summary))
      sendJson(res, 200, { sessions: items })
      return
    }

    if (req.method === 'POST' && pathname === '/api/sessions') {
      const body = await readBody(req)
      const agent = String(body.agent ?? '').trim()
      const args = String(body.args ?? '').trim()
      const cwdRaw = String(body.cwd ?? '').trim()
      if (!SAFE_AGENT.test(agent)) {
        sendJson(res, 400, { error: 'agent 只允许字母、数字、点、下划线、横线' })
        return
      }
      if (args.length > 2000) {
        sendJson(res, 400, { error: 'args 过长' })
        return
      }
      if (cwdRaw.length > 1000) {
        sendJson(res, 400, { error: '工作目录过长' })
        return
      }
      let cwd = process.cwd()
      if (cwdRaw) {
        const resolved = path.resolve(cwdRaw)
        try {
          const stat = await fs.stat(resolved)
          if (!stat.isDirectory()) throw new Error('not a directory')
          cwd = resolved
        } catch {
          sendJson(res, 400, { error: `工作目录不存在: ${cwdRaw}` })
          return
        }
      }
      const name = await createSession(agent, args, cwd)
      const session = await findSession(name)
      sendJson(res, 201, { session: session ? await summary(session) : { name } })
      return
    }

    if (parts[1] === 'sessions' && parts[2]) {
      const name = parts[2]
      if (!SAFE_NAME.test(name)) {
        sendJson(res, 400, { error: '非法会话名' })
        return
      }

      if (req.method === 'GET' && parts.length === 3) {
        const session = await findSession(name)
        if (!session) {
          sendJson(res, 404, { error: 'session not found' })
          return
        }
        const snapshot = await capturePane(name)
        sendJson(res, 200, {
          session: await summary(session),
          snapshot,
          plain: stripAnsi(snapshot),
        })
        return
      }

      if (req.method === 'GET' && parts[3] === 'snapshot') {
        const snapshot = await capturePane(name, { escapes: url.searchParams.get('escapes') === '1' })
        const panes = await listPanes(name)
        sendJson(res, 200, {
          name,
          status: detectStatus(snapshot, panes),
          panes,
          snapshot,
          plain: stripAnsi(snapshot),
        })
        return
      }

      if (req.method === 'POST' && parts[3] === 'input') {
        const body = await readBody(req)
        const text = String(body.text ?? '')
        const enter = body.enter !== false
        if (text.length > 8000) {
          sendJson(res, 400, { error: 'text 过长' })
          return
        }
        await sendText(name, text, enter)
        sendJson(res, 200, { ok: true })
        return
      }

      if (req.method === 'POST' && parts[3] === 'key') {
        const body = await readBody(req)
        const key = String(body.key ?? '')
        if (!SAFE_KEY.test(key)) {
          sendJson(res, 400, { error: '不支持的按键' })
          return
        }
        await sendKey(name, key)
        sendJson(res, 200, { ok: true })
        return
      }

      if (req.method === 'POST' && parts[3] === 'kill') {
        await killSession(name)
        sendJson(res, 200, { ok: true })
        return
      }
    }

    sendJson(res, 404, { error: 'not found' })
  } catch (error) {
    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
})

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host || `${HOST}:${PORT}`}`)
  const match = url.pathname.match(/^\/ws\/session\/([^/]+)$/)
  if (!match) {
    socket.destroy()
    return
  }
  const name = decodeURIComponent(match[1])
  if (!SAFE_NAME.test(name)) {
    socket.destroy()
    return
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request, name)
  })
})

server.listen(PORT, HOST, () => {
  console.log(`[cuwo] psmux = ${PSMUX_BIN}`)
  console.log(`[cuwo] open  http://${HOST}:${PORT}`)
})