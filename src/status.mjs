/**
 * Status detection for a terminal pane.
 *
 * Two layers:
 *  1. psmux / program-status (OSC 7501) is the accurate source when an agent
 *     reports it. The dashboard reads #{window_ps_state} separately if enabled.
 *  2. Screen heuristics below, used as a universal fallback for any TUI agent.
 */

const WAITING_PATTERNS = [
  /\(y\/n\)/i,
  /\[y\/n\]/i,
  /\byes\s*\/\s*no\b/i,
  /do you want/i,
  /would you like/i,
  /\bproceed\?/i,
  /press\s+enter/i,
  /waiting for (your )?input/i,
  /\bpermission\b/i,
  /\bapprove\b/i,
  /❯\s*\d+\./,          // Claude Code style numbered choice
  /enter to select/i,   // Claude Code menu footer
  /esc to cancel/i,
  /↑\/↓ to navigate/,
  /是否(继续|确认|执行)/,
  /请(选择|确认|输入)/,
  /等待(你的)?输入/,
]

const RUNNING_PATTERNS = [
  /esc to interrupt/i,
  /\bthinking[.…]/i,
  /\bworking[.…]/i,
  /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/,
]

const PROMPT_LINE = /(?:^|\s)(?:\$|#|>|❯)\s*$/
const STANDALONE_PROMPT = /^\s*[❯$#>]\s*$/m
const IDLE_FOOTER = /⏵⏵|auto mode|shift\+tab/i

export function stripAnsi(input) {
  return String(input ?? '')
    // CSI: ESC [ ... final byte
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    // OSC: ESC ] ... BEL or ST
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    // Other single-character escapes
    .replace(/\x1b[@-Z\\-_]/g, '')
    .replace(/\r/g, '')
}

export function cleanLines(input) {
  return stripAnsi(input)
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim().length > 0)
}

export function tailLines(input, count = 5) {
  return cleanLines(input)
    .slice(-count)
    .map((line) => line.slice(0, 240))
}

/**
 * @param {string} snapshot raw `capture-pane` output
 * @param {Array<{dead:boolean, deadStatus:number|null}>} panes
 * @returns {'waiting'|'running'|'idle'|'done'|'error'}
 */
export function detectStatus(snapshot, panes = []) {
  const pane = panes[0]

  if (pane?.dead) {
    return pane.deadStatus && pane.deadStatus !== 0 ? 'error' : 'done'
  }

  const lines = cleanLines(snapshot)
  if (lines.length === 0) return 'idle'

  // Claude Code's numbered-choice menus are taller than 10 lines; the prompt
// row can sit above the footer, so look back a little further.
  const tail = lines.slice(-16).join('\n')
  if (WAITING_PATTERNS.some((pattern) => pattern.test(tail))) return 'waiting'
  if (RUNNING_PATTERNS.some((pattern) => pattern.test(tail))) return 'running'

  // Claude Code keeps its input prompt above a footer (auto mode, effort, ...),
  // so the very last line is often not the prompt.
  if (STANDALONE_PROMPT.test(tail)) return 'idle'
  if (IDLE_FOOTER.test(tail)) return 'idle'

  const last = lines[lines.length - 1] ?? ''
  if (PROMPT_LINE.test(last)) return 'idle'

  return 'running'
}

/** What the agent process is, from psmux's pane_current_command. */
export function describePane(pane) {
  if (!pane) return 'unknown'
  return `${pane.command ?? 'shell'} ${pane.size ?? ''}`.trim()
}