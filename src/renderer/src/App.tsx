import { useState } from 'react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { HashRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import {
  Clock,
  Compass,
  Lightbulb,
  ListTodo,
  PieChart,
  Repeat2,
  Settings,
  Sparkles,
  Target,
  type LucideIcon
} from 'lucide-react'
import { HORIZON_SEEDS } from '@shared/constants'
import type { Horizon } from '@shared/types'
import { unwrap } from './lib/api'
import { ToastProvider } from './components/Toast'
import { ReminderProvider } from './components/ReminderProvider'
import { ShortcutProvider } from './components/ShortcutProvider'
import { TimePage } from './pages/TimePage'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { AiPage } from './pages/AiPage'
import { GoalPage } from './pages/GoalPage'
import { HabitsPage } from './pages/HabitsPage'
import { BoxPage } from './pages/BoxPage'
import { SettingsPage } from './pages/SettingsPage'
import { NotFoundPage } from './pages/NotFoundPage'

const HORIZON_ICONS: Record<string, LucideIcon> = {
  todo: ListTodo,
  task: Target,
  insight: Compass
}

const FALLBACK_HORIZONS = HORIZON_SEEDS.map((seed, index) => ({
  key: seed.key,
  name: seed.name,
  zhName: seed.zhName,
  description: seed.description,
  placeholder: seed.placeholder,
  color: seed.color,
  sortOrder: seed.sortOrder ?? index
}))

function BrandMark(): React.JSX.Element {
  return (
    <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true" className="brand-mark">
      <circle cx="22" cy="22" r="20" fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.4" />
      <circle cx="22" cy="22" r="15.5" fill="none" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.2" />
      <path
        d="M11.5 23.2c3.1-7.3 17.9-7.3 21 0-3.1 7.3-17.9 7.3-21 0Z"
        fill="currentColor"
        fillOpacity="0.94"
      />
      <circle cx="22" cy="23.2" r="4.1" fill="#1F2B27" />
      <circle cx="23.6" cy="21.5" r="1.25" fill="currentColor" />
    </svg>
  )
}

function AppShell(): React.JSX.Element {
  const location = useLocation()
  const horizonsQuery = useQuery({
    queryKey: ['horizons'],
    queryFn: () => unwrap(window.reflect.horizons.list()),
    staleTime: 60_000
  })
  const horizons: Horizon[] =
    horizonsQuery.data && horizonsQuery.data.length > 0 ? horizonsQuery.data : FALLBACK_HORIZONS

  const mainNav = [
    { to: '/time', label: '时间记录', Icon: Clock },
    { to: '/analytics', label: '时间分析', Icon: PieChart },
    { to: '/ai', label: 'AI 复盘', Icon: Sparkles }
  ] as const
  const mobileNav = [
    { to: '/time', label: '记录', Icon: Clock },
    { to: '/analytics', label: '分析', Icon: PieChart },
    { to: '/ai', label: '复盘', Icon: Sparkles },
    { to: '/goals/todo', label: '行动', Icon: ListTodo },
    { to: '/settings', label: '设置', Icon: Settings }
  ] as const
  const extraActionNav = [
    { to: '/habits', name: 'Habits', zhName: '习惯系统', color: '#B36A8E', Icon: Repeat2 },
    { to: '/box', name: 'Box', zhName: '灵感箱', color: '#D7A33D', Icon: Lightbulb }
  ] as const

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark />
          <div className="brand-copy">
            <span className="brand-name">
              reflect<span className="brand-dot">.</span>
            </span>
            <span className="brand-tagline">看见时间，看见自己</span>
          </div>
        </div>

        <nav className="side-nav" aria-label="主导航">
          <p className="nav-label">回看</p>
          {mainNav.map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `nav-item ${isActive ? 'is-active' : ''}`}
            >
              <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}

          <p className="nav-label nav-label-spaced">行动系统</p>
          {horizons.map((horizon) => {
            const Icon = HORIZON_ICONS[horizon.key] ?? Target
            return (
              <NavLink
                key={horizon.key}
                to={`/goals/${horizon.key}`}
                className={({ isActive }) => `nav-item nav-item-goal ${isActive ? 'is-active' : ''}`}
              >
                <span
                  className="nav-goal-icon"
                  style={{ color: horizon.color, background: `${horizon.color}26` }}
                  aria-hidden="true"
                >
                  <Icon size={16} strokeWidth={1.9} />
                </span>
                <span className="nav-goal-copy">
                  <span className="nav-goal-name">{horizon.name}</span>
                  <span className="nav-goal-zh">{horizon.zhName}</span>
                </span>
              </NavLink>
            )
          })}
          {extraActionNav.map(({ to, name, zhName, color, Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `nav-item nav-item-goal ${isActive ? 'is-active' : ''}`}
            >
              <span
                className="nav-goal-icon"
                style={{ color, background: `${color}26` }}
                aria-hidden="true"
              >
                <Icon size={16} strokeWidth={1.9} />
              </span>
              <span className="nav-goal-copy">
                <span className="nav-goal-name">{name}</span>
                <span className="nav-goal-zh">{zhName}</span>
              </span>
            </NavLink>
          ))}
        </nav>

        <div className="side-foot">
          <p className="side-hotkey-hint">
            <span>桌面快捷键</span>
            按按钮右上角的组合键即可触发
          </p>
          <div className="side-quote">
            <span className="side-quote-mark" aria-hidden="true">
              “
            </span>
            <p>
              不追赶时间，
              <br />
              只是更清楚地看见它。
            </p>
          </div>
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              `nav-item side-settings ${isActive || location.pathname === '/settings' ? 'is-active' : ''}`
            }
          >
            <Settings size={19} strokeWidth={1.8} aria-hidden="true" />
            <span>设置</span>
          </NavLink>
        </div>
      </aside>

      <main className="main">
        <div className="page" key={location.pathname}>
          <Outlet />
        </div>
      </main>

      <nav className="mobile-tabbar" aria-label="移动端主导航">
        {mobileNav.map(({ to, label, Icon }) => {
          const isAction = to === '/goals/todo'
          const active = isAction
            ? location.pathname.startsWith('/goals') || location.pathname === '/habits' || location.pathname === '/box'
            : location.pathname === to
          return (
            <NavLink
              key={to}
              to={to}
              className={`mobile-tab ${active ? 'is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          )
        })}
      </nav>
    </div>
  )
}

export default function App(): React.JSX.Element {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: true,
            staleTime: 3_000
          }
        }
      })
  )

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <HashRouter>
          <ShortcutProvider>
            <ReminderProvider>
              <Routes>
                <Route element={<AppShell />}>
                  <Route index element={<Navigate to="/time" replace />} />
                  <Route path="time" element={<TimePage />} />
                  <Route path="analytics" element={<AnalyticsPage />} />
                  <Route path="ai" element={<AiPage />} />
                  <Route path="goals/:horizonKey" element={<GoalPage />} />
                  <Route path="habits" element={<HabitsPage />} />
                  <Route path="box" element={<BoxPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Routes>
            </ReminderProvider>
          </ShortcutProvider>
        </HashRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}
