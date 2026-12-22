import { describe, expect, it } from 'vitest'
import { SYNC_VERSION } from '@shared/sync'
import { openDatabase } from '@main/db/connection'
import { CommitmentService } from '@main/modules/commitments'
import { SettingsStore } from '@main/modules/settings-store'
import { SyncService } from '@main/modules/sync/sync-service'

function createWorkspace(startAt: number): {
  db: ReturnType<typeof openDatabase>
  commitments: CommitmentService
  sync: SyncService
  clock: { now: number }
} {
  const db = openDatabase(':memory:')
  const clock = { now: startAt }
  const commitments = new CommitmentService(db, () => clock.now)
  const sync = new SyncService(db, new SettingsStore(db, () => clock.now), () => clock.now)
  return { db, commitments, sync, clock }
}

describe('desktop plaintext sync snapshots with progress notes', () => {
  it('exports current stage, progress history and planning fields, then restores them elsewhere', () => {
    const a = createWorkspace(10_000)
    const b = createWorkspace(20_000)
    const item = a.commitments.create({
      horizonKey: 'task',
      title: '提交年度报告',
      targetDate: '2026-12-26',
      estimatedMinutes: 120,
      waitReason: '本周最重要的一件事',
      importance: 9
    })
    a.clock.now = 11_000
    a.commitments.addProgress(item.id, { text: '初稿完成' })
    a.clock.now = 12_000
    a.commitments.addProgress(item.id, { text: '已提交，等待审批回复' })

    const exported = a.sync.buildPayload(99_000)
    expect(exported.version).toBe(SYNC_VERSION)
    expect(exported.commitments[0]).toMatchObject({
      id: item.id,
      estimatedMinutes: 120,
      waitReason: '本周最重要的一件事',
      importance: 9,
      currentStage: '已提交，等待审批回复',
      stageUpdatedAt: 12_000
    })
    expect(exported.commitmentProgress.map((entry) => entry.text)).toEqual([
      '初稿完成',
      '已提交，等待审批回复'
    ])

    b.sync.applyPayload(exported)
    expect(b.commitments.get(item.id)).toMatchObject({
      currentStage: '已提交，等待审批回复',
      stageUpdatedAt: 12_000,
      importance: 9
    })
    expect(b.commitments.listProgress(item.id).map((entry) => entry.text)).toEqual([
      '初稿完成',
      '已提交，等待审批回复'
    ])
    a.db.close()
    b.db.close()
  })

  it('keeps notes appended on either device and removes them only when the commitment is deleted', () => {
    const a = createWorkspace(10_000)
    const b = createWorkspace(20_000)
    const item = a.commitments.create({
      horizonKey: 'todo',
      title: '给编辑回信',
      estimatedMinutes: 15,
      waitReason: '午休前可以写完'
    })
    a.clock.now = 11_000
    a.commitments.addProgress(item.id, { text: '已开始处理' })
    b.sync.applyPayload(a.sync.buildPayload(30_000))

    b.clock.now = 40_000
    b.commitments.addProgress(item.id, { text: '已回复，等待编辑确认' })
    // A third device still holds the older snapshot from before B advanced the goal.
    const stale = createWorkspace(15_000)
    stale.sync.applyPayload(a.sync.buildPayload(30_000))
    expect(stale.commitments.get(item.id).currentStage).toBe('已开始处理')

    a.sync.applyPayload(b.sync.buildPayload(50_000))
    stale.sync.applyPayload(b.sync.buildPayload(50_000))
    expect(a.commitments.get(item.id).currentStage).toBe('已回复，等待编辑确认')
    expect(stale.commitments.get(item.id).currentStage).toBe('已回复，等待编辑确认')
    expect(stale.commitments.listProgress(item.id).map((entry) => entry.text)).toEqual([
      '已开始处理',
      '已回复，等待编辑确认'
    ])
    expect(a.commitments.listProgress(item.id).map((entry) => entry.text)).toEqual([
      '已开始处理',
      '已回复，等待编辑确认'
    ])

    a.clock.now = 70_000
    a.commitments.remove(item.id)
    const afterDelete = a.sync.buildPayload(80_000)
    expect(afterDelete.commitments).toEqual([])
    expect(afterDelete.commitmentProgress).toEqual([])
    b.sync.applyPayload(afterDelete)
    expect(b.commitments.list('todo')).toEqual([])
    expect(b.db.prepare('SELECT COUNT(*) AS count FROM commitment_progress').get()).toEqual({ count: 0 })
    a.db.close()
    b.db.close()
    stale.db.close()
  })
})
