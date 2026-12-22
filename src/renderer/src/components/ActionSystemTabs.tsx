import type { CSSProperties } from 'react'
import { NavLink } from 'react-router-dom'

const TABS = [
  { to: '/goals/todo', name: 'Todo', zhName: '短期任务', color: '#C96F4A' },
  { to: '/goals/task', name: 'Task', zhName: '中期任务', color: '#3F7F78' },
  { to: '/goals/insight', name: 'Insight', zhName: '长期方向', color: '#6C7BD9' },
  { to: '/habits', name: 'Habits', zhName: '习惯系统', color: '#B36A8E' },
  { to: '/box', name: 'Box', zhName: '灵感箱', color: '#D7A33D' }
]

/** Secondary navigation for the action section, shared by every page so mobile users can reach each system. */
export function ActionSystemTabs({ active }: { active: string }): React.JSX.Element {
  return (
    <nav className="goal-horizon-tabs action-system-tabs" aria-label="切换行动系统">
      {TABS.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          className={`goal-horizon-tab ${active === item.to ? 'is-active' : ''}`}
          style={{ '--tab-color': item.color } as CSSProperties}
        >
          <span className="goal-horizon-dot" aria-hidden="true" />
          <strong>{item.name}</strong>
          <small>{item.zhName}</small>
        </NavLink>
      ))}
    </nav>
  )
}
