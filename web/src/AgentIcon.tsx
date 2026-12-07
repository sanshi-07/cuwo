import { CodeOutlined, OpenAIOutlined, RobotOutlined } from '@ant-design/icons'

type AgentIconProps = {
  agent?: string | null
  size?: number
  className?: string
}

function ClaudeMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <g strokeWidth="2.4" strokeLinecap="round">
        <path d="M12 3v18" />
        <path d="M4.2 7.5l15.6 9" />
        <path d="M19.8 7.5l-15.6 9" />
      </g>
    </svg>
  )
}

function GeminiMark() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2c.6 5.2 4.2 8.8 9.4 9.4-5.2.6-8.8 4.2-9.4 9.4-.6-5.2-4.2-8.8-9.4-9.4C7.8 10.8 11.4 7.2 12 2z" />
    </svg>
  )
}

function GrokMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <g strokeWidth="2.6" strokeLinecap="round">
        <path d="M5 4l14 16" />
        <path d="M19 4L5 20" />
      </g>
    </svg>
  )
}

function Letter({ children }: { children: string }) {
  return <span className="agent-letter">{children}</span>
}

export function AgentIcon({ agent, size = 18, className = '' }: AgentIconProps) {
  const raw = (agent ?? '').trim()
  const key = raw.toLowerCase()

  let kind = 'unknown'
  let glyph = <RobotOutlined />

  if (key.includes('claude') || key.includes('anthropic')) {
    kind = 'claude'
    glyph = <ClaudeMark />
  } else if (key.includes('codex') || key.includes('openai') || key.includes('gpt')) {
    kind = 'codex'
    glyph = <OpenAIOutlined />
  } else if (key.includes('gemini') || key.includes('google')) {
    kind = 'gemini'
    glyph = <GeminiMark />
  } else if (key.includes('grok') || key === 'xai') {
    kind = 'grok'
    glyph = <GrokMark />
  } else if (key === 'pi' || key.startsWith('pi-')) {
    kind = 'pi'
    glyph = <Letter>π</Letter>
  } else if (key.includes('deepseek')) {
    kind = 'deepseek'
    glyph = <Letter>D</Letter>
  } else if (key.includes('qwen')) {
    kind = 'qwen'
    glyph = <Letter>Q</Letter>
  } else if (key.includes('cursor')) {
    kind = 'cursor'
    glyph = <Letter>C</Letter>
  } else if (key.includes('copilot')) {
    kind = 'copilot'
    glyph = <RobotOutlined />
  } else if (key.includes('aider')) {
    kind = 'aider'
    glyph = <Letter>A</Letter>
  } else if (key.includes('cline')) {
    kind = 'cline'
    glyph = <Letter>C</Letter>
  } else if (key.includes('windsurf')) {
    kind = 'windsurf'
    glyph = <Letter>W</Letter>
  } else if (key.includes('kimi') || key.includes('moonshot')) {
    kind = 'kimi'
    glyph = <Letter>K</Letter>
  } else if (key.includes('ollama')) {
    kind = 'ollama'
    glyph = <Letter>O</Letter>
  } else if (key.includes('opencode')) {
    kind = 'opencode'
    glyph = <CodeOutlined />
  } else if (['bash', 'sh', 'zsh', 'fish', 'pwsh', 'shell'].includes(key)) {
    kind = 'shell'
    glyph = <CodeOutlined />
  } else if (key) {
    kind = 'other'
    glyph = <Letter>{raw.charAt(0).toUpperCase()}</Letter>
  }

  return (
    <span
      className={`agent-icon agent-${kind} ${className}`.trim()}
      style={{ width: size, height: size }}
      title={raw || 'agent'}
    >
      {glyph}
    </span>
  )
}