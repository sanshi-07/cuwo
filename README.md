# cuwo

用 **psmux**（Windows 原生 tmux）托管多个 TUI Agent，提供一个很薄的 Web 汇总/接管层。

`cuwo` 是古英语里的信鸽——替人跑腿、把消息送到对岸。

- Agent 本体不变：`cuwo claude` 里跑的就是真的 `claude`，`cuwo codex` 就是真的 `codex`
- 会话持久：关掉终端，agent 继续跑；`cuwo attach` 随时接回
- Agent 进程退出后会话自动结束（启动时用 `exec` 替换外壳），不会残留空 shell，看板里也会自动消失
- 汇总页：左侧会话栏 + 右侧实时终端
- 会话栏直接用 **Ant Design X** 的 `Conversations`（状态点、最近一行输出、每项菜单可关闭），空状态用 `Welcome`，输入区用 `Sender`，不手写聊天组件
- 接管：选中会话即打开实时终端（xterm.js over WebSocket），底部输入框 + 常用按键（Esc/↑/↓/Tab/Enter/Ctrl-C）
- 首次连接回放滚动历史；WebSocket 断线自动重连（指数退避）；手机宽度侧栏收进抽屉；等待输入的会话数量显示在标签页标题
- 不自己实现 PTY、终端协议、会话守护：全部由 psmux 提供

## 看板功能

- **界面风格**：Grok 式纯黑画布、单色灰阶、白色胶囊按钮、居中 composer，深色终端铺满主区域
- **Agent 识别**：侧栏、标题栏、命令面板、欢迎页显示 agent 图标（Claude / Codex / Pi / Gemini / Grok / DeepSeek / Cursor / Aider / shell 等），未知 agent 用首字母兜底
- **会话分组**：置顶 → 等待输入 → 错误 → 运行中 → 空闲 → 未知 → 完成；每项菜单可置顶/取消置顶/关闭
- **等待优先**：等待输入的会话排前，标题栏显示数量，切到后台也能看到
- **运行耗时**：运行中会话在标题栏显示已运行时长（`3m12s`）
- **停止按钮**：`Sender` 在运行时显示停止，一键给 agent 发 `Ctrl-C`
- **桌面通知**：浏览器允许后，会话进入“等待输入”时弹通知（点侧栏底部按钮授权）
- **命令面板**：新建会话、刷新、跳到下一个等待、发送 Ctrl-C、关闭当前、切换任意会话
- **工作目录**：新建会话可输入/浏览目录，会话列表显示目录尾段；命令行 `--cwd` 启动的会话同样显示
- **终端搜索**：`Ctrl/Cmd+F` 搜当前屏幕与回滚；`Enter`/`Shift+Enter` 下一个/上一个；`Esc` 关闭
- **终端链接**：输出里的 URL 可点击；向上滚动后右下角出现“回到底部”

### 快捷键

| 键 | 作用 |
|---|---|
| `Ctrl/Cmd + K` | 打开/关闭命令面板 |
| `Alt + J` | 跳到下一个等待输入的会话 |
| `Ctrl/Cmd + F` | 终端内搜索（焦点在终端时） |
| `Enter` / `Shift+Enter` | 输入框发送 / 换行 |
| `Esc` | 关闭搜索 / 命令面板 |

## 依赖

- Windows 10/11
- Node.js ≥ 20
- [psmux](https://github.com/psmux/psmux)（在 PATH 中，或用 `PSMUX_BIN` 指定 `psmux.exe`）
- 前端依赖 Ant Design X 1.x（`@ant-design/x`，配 antd 5；2.x 需要 antd 6）

可选：Claude Code agent teams 需要 PowerShell 7+（`winget install --id Microsoft.PowerShell`）。

## 启动

```bash
# 0. 首次安装并构建前端（产物写入 dist/）
npm install
npm run build

# 1. 开一个持久会话并运行真实 agent（当前目录）
bash bin/cuwo claude

# 2. 另开终端，启动看板
bash bin/cuwo web
# 浏览器打开 http://127.0.0.1:8787
# 直接定位某个会话：http://127.0.0.1:8787/?session=cuwo-claude-153012-42
```

想让 `cuwo` 直接可用，把 `bin` 放进 PATH（Git Bash）：

```bash
export PATH="/path/to/cuwo/bin:$PATH"
cuwo claude
```

Windows cmd / PowerShell 用 `bin\cuwo.cmd`。它会自己定位 Git Bash（从 PATH 上的 `git.exe` 推导，或查常见安装目录），不依赖 `bash` 在 PATH 里的顺序——系统自带的 `C:\Windows\System32\bash.exe` 是 WSL 存根，直接用会报“未安装分发版”。需要指定时设 `CUWO_BASH` 环境变量。

命令行拉起的会话和网页新建的会话是同一批 psmux 会话，看板会自动显示，无需额外注册。

开发前端时用 `npm run dev:web`（Vite 5173，`/api` 和 `/ws` 代理到 8787）。

常用命令：

```bash
cuwo claude                          # 新会话 + attach（当前目录）
cuwo --cwd ~/projects/demo claude    # 指定工作目录
cuwo codex --model o3                # 参数原样传给 agent
cuwo ls                              # 列出会话
cuwo attach cuwo-claude-153012-42
cuwo kill cuwo-claude-153012-42
cuwo web                             # 启动看板
```

在会话里脱离但不杀进程：`Ctrl-B`，然后 `d`。

## 看板接口

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/health` | psmux 路径、平台 |
| GET | `/api/fs?path=` | 目录浏览（只返回子目录，供新建会话选工作目录） |
| GET | `/api/sessions` | 会话 + 状态 + 最近输出 |
| POST | `/api/sessions` | `{"agent":"claude","args":"--resume","cwd":"D:/proj"}` 新建；`cwd` 省略时用服务端当前目录 |
| GET | `/api/sessions/:name` | 快照 + 摘要 |
| GET | `/api/sessions/:name/snapshot` | 纯屏幕快照（`?escapes=1` 带 ANSI） |
| POST | `/api/sessions/:name/input` | `{"text":"y","enter":true}` |
| POST | `/api/sessions/:name/key` | `{"key":"C-c"}` |
| POST | `/api/sessions/:name/kill` | 关闭会话 |
| WS | `/ws/session/:name` | 实时终端：`snapshot`（含最多 1500 行滚动历史）+ 控制模式 `output`；输入按原始字节回传；会话结束推 `exit` 后断开 |

底层就是这些 psmux 命令，没有别的魔法：

```bash
psmux list-sessions
psmux capture-pane -p -t <name>
psmux send-keys -t <name> -H 79 6b; psmux send-keys -t <name> Enter   # 文本按 UTF-8 十六进制发送
psmux new-session -d -s <name> -c <cwd>
psmux kill-session -t <name>
psmux -CC                      # 控制模式：实时 %output 流
```

> 输入用 `-H` 十六进制而不是 `-l`：Windows 命令行跨 UTF-16/UTF-8 边界时，中文等非 ASCII 参数可能被吞掉。

## 状态判定

1. **优先**：psmux 的 OSC 7501 program status（agent 主动上报时）
   ```bash
   psmux set -g program-status on
   psmux list-windows -F '#{window_name} #{window_ps_state}'
   ```
   映射：`working→running`、`blocked→waiting`、`done→done`、`error→error`、`idle→idle`。
2. **兜底**：`capture-pane` 末尾 16 行正则（`(y/n)`、`Do you want`、`❯ 1.`、`Enter to select` 等），任何 TUI 都能用。
3. **进程退出**：`list-panes` 的 `pane_dead` / `pane_dead_status`。

## 安全

- 服务只监听 `127.0.0.1`。
- 终端等于任意代码执行；不要直接把端口暴露到公网。
- `/api/fs` 只列目录、不读文件内容，但能浏览本机目录树；同样只应在本机使用。
- 手机/外网访问请走 Tailscale 或 SSH 隧道，例如：
  ```bash
  ssh -L 8787:127.0.0.1:8787 user@host
  ```
- `send-keys` 走 `execFile` + 参数数组，不经过 shell 拼接。

## 目录

```
src/psmux.mjs     psmux CLI 封装（list/capture/send/new/kill）
src/status.mjs    ANSI 清理 + 状态启发式
src/server.mjs    HTTP API + WebSocket + 静态文件
web/              前端源码（React + Vite + Ant Design + Ant Design X + xterm.js）
web/src/AgentIcon.tsx  agent 图标映射（Claude / Codex / Pi / Gemini / Grok 等）
dist/             前端构建产物（npm run build）
bin/cuwo           启动器（cuwo claude / cuwo web / cuwo --cwd <dir>）
bin/cuwo.cmd       Windows cmd / PowerShell 包装
```

## 许可

[MIT](LICENSE)