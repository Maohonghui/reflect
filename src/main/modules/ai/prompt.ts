import { buildSnapshot, type BuildSnapshotParams } from '@shared/snapshot'
import type { ReportChatMessage } from '@shared/report-prompt'

export { buildSnapshot }
export type { BuildSnapshotParams }
export {
  REPORT_SYSTEM_PROMPT,
  buildReportMessages,
  buildRepairMessages
} from '@shared/report-prompt'

export type ChatMessage = ReportChatMessage
