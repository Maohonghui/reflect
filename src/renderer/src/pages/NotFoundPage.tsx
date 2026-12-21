import { useLocation, useNavigate } from 'react-router-dom'
import { Compass, Home } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'

export function NotFoundPage(): React.JSX.Element {
  const navigate = useNavigate()
  const location = useLocation()

  return (
    <div className="page not-found-page">
      <div className="panel not-found-panel">
        <span className="not-found-code" aria-hidden="true">
          404
        </span>
        <EmptyState
          icon={Compass}
          title="这一页走丢了"
          description={`没有找到地址为「${location.pathname}」的页面。也许是链接写错了，或者它已经搬到了别处。`}
          action={
            <button type="button" className="btn btn-primary" onClick={() => navigate('/time')}>
              <Home size={16} aria-hidden="true" />
              回到时间记录
            </button>
          }
        />
      </div>
    </div>
  )
}
