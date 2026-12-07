import type { Health, Session } from './types'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...init,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data as T
}

export const getHealth = () => request<Health>('/api/health')

export const getSessions = () => request<{ sessions: Session[] }>('/api/sessions')

export const getSession = (name: string) =>
  request<{ session: Session; snapshot: string; plain: string }>(
    `/api/sessions/${encodeURIComponent(name)}`,
  )

export interface DirEntry {
  name: string
  path: string
}

export interface DirListing {
  path: string
  parent: string | null
  dirs: DirEntry[]
}

/** List sub-directories only, for the working-directory picker. */
export const getDirs = (path?: string) =>
  request<DirListing>(`/api/fs${path ? `?path=${encodeURIComponent(path)}` : ''}`)

export const createSession = (agent: string, args: string, cwd = '') =>
  request<{ session: Session }>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify({ agent, args, cwd }),
  })

export const sendInput = (name: string, text: string, enter = true) =>
  request<{ ok: true }>(`/api/sessions/${encodeURIComponent(name)}/input`, {
    method: 'POST',
    body: JSON.stringify({ text, enter }),
  })

export const sendKey = (name: string, key: string) =>
  request<{ ok: true }>(`/api/sessions/${encodeURIComponent(name)}/key`, {
    method: 'POST',
    body: JSON.stringify({ key }),
  })

export const killSession = (name: string) =>
  request<{ ok: true }>(`/api/sessions/${encodeURIComponent(name)}/kill`, {
    method: 'POST',
    body: '{}',
  })