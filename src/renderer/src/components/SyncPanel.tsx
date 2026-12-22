import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Folder,
  FolderOpen,
  Loader2,
  RefreshCw,
  Unlink,
  Upload
} from 'lucide-react'
import type { MergeStats, SyncDirection } from '@shared/types'
import { getErrorMessage, unwrap } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { useToast } from './Toast'

const DIRECTION_LABEL: Record<SyncDirection, string> = {
  pushed: '本机 → 网盘文件',
  pulled: '网盘文件 → 本机',
  merged: '双向合并',
  unchanged: '双方已一致'
}

function mergeSummary(stats: MergeStats): string {
  return `新增 ${stats.added} · 更新 ${stats.updated} · 删除 ${stats.deleted}`
}

type BusyAction = 'choose' | 'clear' | 'sync' | 'export' | 'import' | 'open' | null

/**
 * Plaintext folder sync controls. The payload is intentionally unencrypted so
 * the user's cloud-drive client can carry it to Reflect Mobile.
 */
export function SyncPanel(): React.JSX.Element {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [busy, setBusy] = useState<BusyAction>(null)

  const statusQuery = useQuery({
    queryKey: ['sync', 'status'],
    queryFn: async () => unwrap(window.reflect.sync.getStatus())
  })
  const status = statusQuery.data
  const isMobile = status !== undefined && !status.available

  const refreshAll = async (): Promise<void> => {
    await queryClient.invalidateQueries()
  }

  const run = async (action: Exclude<BusyAction, null>, task: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(action)
    try {
      await task()
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setBusy(null)
    }
  }

  const handleChoose = (): void =>
    void run('choose', async () => {
      const next = await unwrap(window.reflect.sync.chooseFolder())
      if (!next) return
      const result = await unwrap(window.reflect.sync.now())
      await refreshAll()
      toast(`同步文件夹已就绪，已${DIRECTION_LABEL[result.direction]}。`)
    })

  const handleSync = (): void =>
    void run('sync', async () => {
      const result = await unwrap(window.reflect.sync.now())
      await refreshAll()
      if (result.stats.changed) {
        toast(`同步完成：${DIRECTION_LABEL[result.direction]}（${mergeSummary(result.stats)}）。`)
      } else {
        toast('同步完成：本机和网盘文件已经一致。')
      }
    })

  const handleClear = (): void =>
    void run('clear', async () => {
      await unwrap(window.reflect.sync.clearFolder())
      await refreshAll()
      toast('已关闭同步；网盘里已有的文件不会被删除。')
    })

  const handleOpen = (): void =>
    void run('open', async () => {
      await unwrap(window.reflect.sync.openFolder())
    })

  const handleExport = (): void =>
    void run('export', async () => {
      const result = await unwrap(window.reflect.sync.exportFile())
      if (!result) return
      toast(`已导出明文文件「${result.fileName}」。`)
    })

  const handleImport = (): void =>
    void run('import', async () => {
      const result = await unwrap(window.reflect.sync.importFile())
      if (!result) return
      await refreshAll()
      toast(`已导入「${result.fileName}」并合并：${mergeSummary(result.stats)}。`)
    })

  return (
    <section className="panel sync-panel" aria-labelledby="sync-title">
      <div className="panel-head">
        <div>
          <span className="eyebrow">同步与备份 · Plaintext Sync</span>
          <h2 id="sync-title" className="panel-title">
            明文网盘同步
          </h2>
        </div>
        <span className={`sync-state-pill ${status?.folderPath || isMobile ? 'is-on' : ''}`}>
          {isMobile ? '文件互传' : status?.folderPath ? '已开启' : '未开启'}
        </span>
      </div>

      <p className="sync-intro">
        {isMobile ? (
          <>
            手机端把时间记录、词条、Todo / Task / Insight、习惯与打卡、灵感箱、复盘报告和 Insight 对话导出为一个<strong>不加密、可读的 JSON 文件</strong>
            ，保存到手机文件或分享给网盘 App。导入电脑导出的同一个文件时，会与手机本机数据自动合并；再次导出，即可把手机端的改动写回文件。数据不经过
            Reflect 服务器，也不会自动上传或覆盖云端文件；API Key、AI 接口设置和本地偏好不会写入同步文件。
          </>
        ) : (
          <>
            把时间记录、词条、Todo / Task / Insight、习惯与打卡、灵感箱、复盘报告和 Insight 对话写成一个<strong>不加密、可读的 JSON 文件</strong>
            ，放在你选择的网盘同步目录里，由网盘客户端自动带到手机。数据不经过 Reflect
            服务器；API Key、AI 接口设置和本地偏好不会写入同步文件。
          </>
        )}
      </p>
      <p className="sync-warning">
        <AlertTriangle size={14} aria-hidden="true" />
        同步文件是明文，任何能打开该网盘目录的人都能读到内容；请不要放在公共共享目录。
      </p>

      {statusQuery.isLoading ? (
        <div className="sync-skeleton" aria-busy="true">
          <div className="skeleton skeleton-line skeleton-line-wide" />
          <div className="skeleton skeleton-line" />
        </div>
      ) : statusQuery.isError ? (
        <div className="form-error" role="alert">
          <span>{getErrorMessage(statusQuery.error)}</span>
          <button type="button" className="btn btn-soft btn-xs" onClick={() => void statusQuery.refetch()}>
            重试
          </button>
        </div>
      ) : status ? (
        <>
          {status.available ? (
            <>
              <div className="sync-status-grid">
            <div className="sync-status-item sync-status-folder">
              <span className="sync-status-icon" aria-hidden="true">
                <Folder size={17} />
              </span>
              <div>
                <span className="sync-status-label">同步文件夹</span>
                <strong title={status.folderPath ?? undefined}>
                  {status.folderPath ?? '还没有选择文件夹'}
                </strong>
                {status.folderPath ? (
                  <small>
                    文件：{status.fileName} · {status.exists ? '已生成' : '将在首次同步时生成'}
                  </small>
                ) : (
                  <small>建议选择坚果云、OneDrive 或其他网盘客户端的本地同步目录</small>
                )}
              </div>
            </div>
            <div className="sync-status-item">
              <span className="sync-status-icon" aria-hidden="true">
                {status.lastResult ? <CheckCircle2 size={17} /> : <RefreshCw size={17} />}
              </span>
              <div>
                <span className="sync-status-label">最近一次同步</span>
                <strong>
                  {status.lastResult ? DIRECTION_LABEL[status.lastResult.direction] : '尚未同步'}
                </strong>
                <small>
                  {status.lastResult
                    ? `${formatDateTime(status.lastResult.at)} · ${mergeSummary(status.lastResult.stats)}`
                    : status.folderPath
                      ? '点击「立即同步」写入文件，再由网盘客户端上传'
                      : '设置文件夹后即可开始'}
                </small>
              </div>
            </div>
          </div>

          <div className="sync-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleChoose}
              disabled={busy !== null}
            >
              {busy === 'choose' ? (
                <Loader2 size={16} className="spin" aria-hidden="true" />
              ) : (
                <Folder size={16} aria-hidden="true" />
              )}
              {status.folderPath ? '更换同步文件夹' : '选择同步文件夹'}
            </button>
            {status.folderPath ? (
              <>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={handleSync}
                  disabled={busy !== null}
                >
                  {busy === 'sync' ? (
                    <Loader2 size={16} className="spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size={16} aria-hidden="true" />
                  )}
                  立即同步
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={handleOpen}
                  disabled={busy !== null}
                >
                  {busy === 'open' ? (
                    <Loader2 size={16} className="spin" aria-hidden="true" />
                  ) : (
                    <FolderOpen size={16} aria-hidden="true" />
                  )}
                  打开文件夹
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-danger-text"
                  onClick={handleClear}
                  disabled={busy !== null}
                >
                  {busy === 'clear' ? (
                    <Loader2 size={16} className="spin" aria-hidden="true" />
                  ) : (
                    <Unlink size={16} aria-hidden="true" />
                  )}
                  关闭同步
                </button>
              </>
            ) : null}
              </div>
            </>
          ) : (
            <div className="sync-mobile-note">
              <span className="sync-status-icon" aria-hidden="true">
                <RefreshCw size={17} />
              </span>
              <div>
                <strong>手机端通过明文文件同步</strong>
                <small>
                  点「导出明文文件」把 {status.fileName} 保存到手机或发送给网盘 App；在另一台设备上点「导入明文文件」选择同一个
                  JSON 文件，Reflect 会按最新修改时间自动合并双方的内容，并把删除操作一并同步。手机端不会自动读写网盘目录，需要你手动选择导入和导出。
                </small>
              </div>
            </div>
          )}

          <div className={`sync-portable ${status.available ? '' : 'is-mobile'}`}>
            <div>
              <strong>{status.available ? '手动导入 / 导出' : '导出给网盘，或从网盘导入'}</strong>
              <span>
                {status.available
                  ? '不经过网盘时，也可以直接把同一个明文 JSON 文件搬到手机。'
                  : '文件名固定为 shijian-sync.json；导入后立即在本机生效并保存。'}
              </span>
            </div>
            <div className="sync-portable-actions">
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={handleExport}
                disabled={busy !== null}
              >
                {busy === 'export' ? (
                  <Loader2 size={15} className="spin" aria-hidden="true" />
                ) : (
                  <Download size={15} aria-hidden="true" />
                )}
                导出明文文件
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={handleImport}
                disabled={busy !== null}
              >
                {busy === 'import' ? (
                  <Loader2 size={15} className="spin" aria-hidden="true" />
                ) : (
                  <Upload size={15} aria-hidden="true" />
                )}
                导入明文文件
              </button>
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}
