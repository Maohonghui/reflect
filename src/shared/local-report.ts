import { LOCAL_REPORT_MODEL } from './constants'
import type { AiReportContent, AiSnapshot, AiSnapshotSlice } from './types'

export { LOCAL_REPORT_MODEL }

function formatHours(hours: number): string {
  return `${Number(hours.toFixed(2))} 小时`
}

function percent(share: number, digits = 1): string {
  return `${(share * 100).toFixed(digits).replace(/\.0$/, '')}%`
}

function categorySuggestion(
  slice: AiSnapshotSlice,
  recordedHours: number
): AiReportContent['suggestions'][number] {
  const share = percent(slice.shareOfRecorded)
  const hours = formatHours(slice.durationHours)
  const reason = `「${slice.categoryName}」约 ${hours}，占已记录时间 ${share}，是这段时间里最主要的一项。`
  switch (slice.categoryId) {
    case 'preset-work':
      return {
        title: '给工作设一个收尾动作',
        action:
          '选一个今天结束工作的固定信号，例如列出明天第一件事、关闭工作窗口，或起身走 5 分钟，再进入下一段时间。',
        reason
      }
    case 'preset-sleep':
      return {
        title: '先把起床时间稳住',
        action:
          '未来三天先固定一个起床时间，睡前半小时把手机放到伸手够不到的位置，并用一句话记下当晚的入睡感受。',
        reason
      }
    case 'preset-gaming':
      return {
        title: '给游戏加一个开始前的约定',
        action:
          '下次打开游戏前先设一个计时器，或写下今天想玩到几点；结束后用一句话记下当时的感受，看看它是放松还是停不下来。',
        reason
      }
    case 'preset-guitar':
      return {
        title: '把练琴放进固定的小块时间',
        action:
          '挑一个每天都能出现的 15–30 分钟，只练一个片段或一首歌的难点，结束时记下今天进步的一个小细节。',
        reason
      }
    case 'preset-fitness':
      return {
        title: '给训练留出恢复的位置',
        action:
          '下次训练前先定好强度和结束时间，练完后留 10 分钟做拉伸或慢走，并顺手把训练后的状态记下来。',
        reason
      }
    default:
      return {
        title: `给「${slice.categoryName}」一个清楚的边界`,
        action: `下次开始「${slice.categoryName}」前先想好这次准备投入多久，结束时用一句话记下它带给你的状态。`,
        reason
      }
  }
}

/**
 * Deterministic, offline reflection built only from the statistics snapshot.
 * No network, no API key and no invented personal context.
 */
export function generateLocalReportContent(snapshot: AiSnapshot): AiReportContent {
  const { range, recordedHours, elapsedHours, unrecordedHours, coverage, byCategory, entryCount } =
    snapshot
  const rangeText = `${range.startDate} 至 ${range.endDate}`
  const top = byCategory[0]
  const second = byCategory[1]
  const coverageText = percent(coverage)
  const lowCoverage = coverage < 0.8

  const observations: AiReportContent['observations'] = [
    {
      title: lowCoverage ? '先看清数据的边界' : '这段时间留下了清晰的记录',
      detail: lowCoverage
        ? `${rangeText} 期间，你记录了 ${formatHours(recordedHours)}，同期已流逝 ${formatHours(elapsedHours)}，覆盖率约 ${coverageText}。未记录的部分只代表还没有命名，不等于浪费或休息；下面的观察只基于已记录的内容。`
        : `${rangeText} 期间，你记录了 ${formatHours(recordedHours)}，同期已流逝 ${formatHours(elapsedHours)}，覆盖率约 ${coverageText}。较完整的记录让时间构成更清楚，以下观察都来自这些已命名的时段。`,
      evidence: `已记录 ${formatHours(recordedHours)} / 已流逝 ${formatHours(elapsedHours)} · 覆盖率 ${coverageText} · ${entryCount} 条记录`
    }
  ]

  if (top) {
    observations.push({
      title: `时间主要流向「${top.categoryName}」`,
      detail: `「${top.categoryName}」约 ${formatHours(top.durationHours)}，占已记录时间的 ${percent(top.shareOfRecorded)}，是这段时间里投入最多的词条。`,
      evidence: `${formatHours(top.durationHours)} · 占已记录 ${percent(top.shareOfRecorded)} · 占已流逝 ${percent(top.shareOfElapsed)}`
    })
  }

  if (second) {
    const topTwoShare = top ? top.shareOfRecorded + second.shareOfRecorded : second.shareOfRecorded
    observations.push({
      title: '时间构成不止一种颜色',
      detail: `除了「${top?.categoryName ?? '首要词条'}」，你也为「${second.categoryName}」留出了约 ${formatHours(second.durationHours)}。前两项合计占已记录时间的 ${percent(topTwoShare)}，其余时间分散在其他词条里。`,
      evidence: `「${second.categoryName}」${formatHours(second.durationHours)} · 占已记录 ${percent(second.shareOfRecorded)} · 前两项合计 ${percent(topTwoShare)}`
    })
  } else if (top) {
    observations.push({
      title: '记录目前集中在单一词条',
      detail: `这段时间只有「${top.categoryName}」留下了记录，其余 ${formatHours(unrecordedHours)} 还没有被命名。等记录覆盖更多时段后，饼图和观察会更有层次。`,
      evidence: `有记录的词条 1 个 · 未记录约 ${formatHours(unrecordedHours)}`
    })
  }

  const goals = snapshot.commitments.included ? snapshot.commitments.goals : []
  const allGoals = goals.flatMap((goal) => goal.items.map((item) => ({ ...item, horizonName: goal.horizonName })))
  const pendingGoals = allGoals.filter((goal) => !goal.done)
  if (snapshot.commitments.included) {
    if (allGoals.length > 0) {
      observations.push({
        title: '目标与时间可以互相照见',
        detail:
          pendingGoals.length > 0
            ? `你愿意一起复盘的目标里，有 ${pendingGoals.length} 项尚未勾选、${allGoals.length - pendingGoals.length} 项已完成。可以留意时间分配里是否已经为它们留出了位置。`
            : `这次一起复盘的目标全部已勾选（共 ${allGoals.length} 项）。回看上面的时间分配，看看哪些投入正在支撑你已经完成的事。`,
        evidence: `未完成 ${pendingGoals.length} 项 · 已完成 ${allGoals.length - pendingGoals.length} 项 · 来自 Todo / Task / Insight`
      })
    } else {
      observations.push({
        title: '目标栏这次是空的',
        detail: '这次复盘没有读到具体的目标条目，所以只观察时间分配，不猜测你的计划。',
        evidence: '任务与目标：0 条'
      })
    }
  }

  const suggestions: AiReportContent['suggestions'] = []
  if (coverage < 0.5) {
    suggestions.push({
      title: '先补一个「锚点记录」',
      action:
        '明天只选一个最想看清的时段，例如起床后或睡前，顺手记一笔，不追求把整天填满。',
      reason: `当前记录覆盖率约 ${coverageText}，先让一小段稳定出现，比一次补全更可持续。`
    })
  } else if (coverage < 0.85) {
    suggestions.push({
      title: '给常被忘记的时段补一笔',
      action: '回头看看这段时间的留白，挑一个最容易想起来的时段补记 1–2 笔，只为让构成更完整。',
      reason: `当前覆盖率约 ${coverageText}，还有约 ${formatHours(unrecordedHours)} 没有命名；少量补记就能让饼图更接近真实感受。`
    })
  } else {
    suggestions.push({
      title: '保留现在的记录节奏',
      action: '继续保持顺手记录的习惯，把省下来的精力用来观察数据背后的感受，而不是追求 100% 覆盖。',
      reason: `当前记录覆盖率约 ${coverageText}，已经足以支持较可靠的回顾。`
    })
  }

  if (top) {
    suggestions.push(categorySuggestion(top, recordedHours))
  }

  if (second) {
    suggestions.push({
      title: `给「${second.categoryName}」留一个固定位置`,
      action: `翻看下一周的安排，先为「${second.categoryName}」留出一个 30–60 分钟的时段，像对待已经约好的事情一样不轻易挪走。`,
      reason: `它占已记录时间的 ${percent(second.shareOfRecorded)}，是你时间构成里真实存在的一部分；固定下来更容易持续。`
    })
  } else {
    suggestions.push({
      title: '让时间构成更立体',
      action: '接下来几天除了最投入的词条，也顺手记下休息、兴趣或运动中的一件小事，看看完整的一天是什么样子。',
      reason: '目前只有一个词条留下了记录，多记录一种颜色，会更容易看出生活的节奏。'
    })
  }

  if (snapshot.commitments.included && pendingGoals[0]) {
    const goal = pendingGoals[0]
    suggestions.push({
      title: '给未完成目标安排一小步',
      action: `为「${goal.title}」写下下一步 20 分钟内就能开始的动作，并把它放进接下来 48 小时的日程里。`,
      reason: `它出现在你愿意一起复盘的目标里，来自「${goal.horizonName}」，目前尚未勾选。让时间分配与目标对齐，从最小的一步开始。`
    })
  } else if (snapshot.commitments.included && allGoals.length > 0) {
    suggestions.push({
      title: '为已完成的目标留一个标记',
      action: '挑一个已经勾选的目标，回想完成它时你投入了哪些时间，并把这个有效做法用到下一件想做的事上。',
      reason: '勾选代表你已经完成了一件在意的事，回顾它是如何发生的，比单纯增加新任务更有价值。'
    })
  }

  suggestions.push({
    title: '主动为恢复留一个位置',
    action:
      '在下一周挑一个 30 分钟的空白时段，不安排任何任务，看看自己当下最想做什么，并把那段时间记下来。',
    reason: `当前还有约 ${formatHours(unrecordedHours)} 没有命名，它可能包含休息、兴趣或任何事；主动留一点恢复的空间，能让时间账本更贴近你想要的生活。`
  })

  return {
    summary: `这份周报由本地规则根据 ${rangeText} 的统计生成，没有联网，也没有调用 DeepSeek。已记录 ${formatHours(recordedHours)}，覆盖率约 ${coverageText}${
      top
        ? `，其中「${top.categoryName}」占已记录时间的 ${percent(top.shareOfRecorded)}`
        : ''
    }。未记录的时间只代表还没有命名，下面的观察与建议只基于已记录的内容。`,
    observations: observations.slice(0, 4),
    suggestions: suggestions.slice(0, 5),
    reflectionQuestion: top
      ? `回看这段时间，「${top.categoryName}」的投入和你此刻真正看重的方向一致吗？哪一小处最值得调整？`
      : '如果明天只能保留一件让你觉得充实的小事，你会选择什么？'
  }
}
