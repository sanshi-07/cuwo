import React from 'react'
import ReactDOM from 'react-dom/client'
import { App as AntApp, ConfigProvider, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: '#f5f5f5',
          colorPrimaryHover: '#d4d4d4',
          colorPrimaryActive: '#a3a3a3',
          colorTextLightSolid: '#0a0a0a',
          colorBgLayout: '#000000',
          colorBgContainer: '#111111',
          colorBgElevated: '#141414',
          colorBorder: '#262626',
          colorBorderSecondary: '#1a1a1a',
          colorText: '#f5f5f5',
          colorTextSecondary: '#a3a3a3',
          colorLink: '#e5e5e5',
          borderRadius: 12,
          fontFamily:
            'Inter, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
        },
      }}
    >
      <AntApp>
        <App />
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
)