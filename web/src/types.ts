export type SessionStatus = 'waiting' | 'running' | 'idle' | 'done' | 'error' | 'unknown'

export interface Pane {
  id: string
  command: string
  dead: boolean
  deadStatus: number | null
  pid: string
  size: string
  cwd?: string
}

export interface Session {
  name: string
  agent: string | null
  windows: number
  status: SessionStatus
  heuristicStatus: SessionStatus
  reportedStatus: SessionStatus | null
  cwd: string | null
  panes: Pane[]
  tail: string[]
  updatedAt: string
}

export interface Health {
  ok: boolean
  psmux: string
  platform: string
  /** Default working directory used when a new session omits `cwd`. */
  cwd: string
  now: string
}