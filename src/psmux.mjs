/**
 * psmux CLI wrapper.
 *
 * psmux is a Windows-native tmux (ConPTY + tmux command language).
 * Everything here shells out to the same binary you would use by hand:
 *   psmux list-sessions / list-panes / capture-pane / send-keys / new-session / kill-session
 *
 * We deliberately do not implement a PTY, ANSI parser or session daemon:
 * psmux already owns all of that.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const execFileAsync = promisify(execFile)

function resolvePsmux() {
  const exe = process.platform === 'win32' ? 'psmux.exe' : 'psmux'
  const candidates = [
    process.env.PSMUX_BIN,
    path.join(os.homedir(), '.local', 'bin', exe),
    path.join(os.homedir(), '.cargo', 'bin', exe),
    exe,
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (candidate === exe) return candidate // let PATH resolve it
    if (fs.existsSync(candidate)) return candidate
  }
  return exe
}

export const PSMUX_BIN = resolvePsmux()

export async function psmux(args, { timeout = 10_000 } = {}) {
  const { stdout, stderr } = await execFileAsync(PSMUX_BIN, args, {
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    encoding: 'utf8',
  })
  return { stdout, stderr }
}

export async function listSessions() {
  let stdout = ''
  try {
    stdout = (await psmux(['list-sessions'])).stdout
  } catch {
    // psmux exits non-zero when no server / no sessions is running.
    return []
  }
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^([^:]+):\s*(\d+)\s+windows?/)
      if (!match) return null
      return { name: match[1].trim(), windows: Number(match[2]), raw: line }
    })
    .filter(Boolean)
}

export async function listPanes(session) {
  try {
    const { stdout } = await psmux([
      'list-panes', '-t', session, '-F',
      '#{pane_id}|#{pane_current_command}|#{pane_dead}|#{pane_dead_status}|#{pane_pid}|#{pane_width}x#{pane_height}|#{pane_current_path}',
    ])
    return stdout
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => {
        const [id, command, dead, deadStatus, pid, size, cwd] = line.split('|')
        return {
          id,
          command,
          dead: dead === '1',
          deadStatus: deadStatus === '' ? null : Number(deadStatus),
          pid,
          size,
          cwd,
        }
      })
  } catch {
    return []
  }
}

export async function capturePane(session, { escapes = false, history = 0 } = {}) {
  try {
    const args = ['capture-pane', '-p', '-t', session]
    if (escapes) args.push('-e')
    // -S -N starts N lines above the visible top, which makes tmux include
    // scrollback. capture-pane clamps to the real history start.
    if (history > 0) args.push('-S', String(-history))
    return (await psmux(args)).stdout
  } catch {
    return ''
  }
}

/**
 * Send literal text (no key-name parsing), optionally followed by Enter.
 *
 * Encode to UTF-8 hex and use `send-keys -H` instead of `-l`: on Windows the
 * command line crosses a UTF-16/UTF-8 boundary, and non-ASCII text passed as
 * an argument can be dropped (e.g. "你好" becoming ""). Hex bytes survive.
 */
export async function sendText(session, text, enter = true) {
  if (text) {
    const hex = Array.from(Buffer.from(text, 'utf8'), (byte) =>
      byte.toString(16).padStart(2, '0'),
    )
    for (let index = 0; index < hex.length; index += 400) {
      await psmux(['send-keys', '-t', session, '-H', ...hex.slice(index, index + 400)])
    }
  }
  if (enter) {
    await psmux(['send-keys', '-t', session, 'Enter'])
  }
}

/** Send one special key: Escape, Enter, Up, Down, Tab, C-c, ... */
export async function sendKey(session, key) {
  await psmux(['send-keys', '-t', session, key])
}

export async function newSession(name, cwd = process.cwd()) {
  const dir = String(cwd).replaceAll('\\', '/')
  await psmux(['new-session', '-d', '-s', name, '-c', dir])
  // The pane's shell needs a moment before send-keys is accepted reliably.
  await sleep(350)
  return name
}

export async function killSession(name) {
  await psmux(['kill-session', '-t', name])
}

export async function sessionExists(name) {
  const sessions = await listSessions()
  return sessions.some((session) => session.name === name)
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))