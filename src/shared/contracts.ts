import { z } from 'zod'
import { LIMITS } from './constants'
import { isValidDateKey, isValidReminderTime } from './date'

const trimmedString = (max: number) => z.string().trim().min(1).max(max)

export const dateKeySchema = z
  .string()
  .refine(isValidDateKey, { message: '日期格式应为 YYYY-MM-DD' })

export const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, { message: '颜色应为 #RRGGBB 格式' })

export const rangeQuerySchema = z
  .object({
    startDate: dateKeySchema,
    endDate: dateKeySchema
  })
  .refine((value) => value.startDate <= value.endDate, {
    message: '开始日期不能晚于结束日期',
    path: ['endDate']
  })
  .refine(
    (value) => {
      const start = Date.parse(`${value.startDate}T00:00:00Z`)
      const end = Date.parse(`${value.endDate}T00:00:00Z`)
      return (end - start) / 86_400_000 + 1 <= LIMITS.reportDays
    },
    { message: '日期范围过大', path: ['endDate'] }
  )

export const createCategoryInputSchema = z.object({
  name: trimmedString(LIMITS.categoryName),
  color: colorSchema
})

export const updateCategoryInputSchema = z
  .object({
    name: trimmedString(LIMITS.categoryName).optional(),
    color: colorSchema.optional(),
    archived: z.boolean().optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: '没有需要修改的内容' })

export const categoryIdSchema = z.object({ id: z.string().min(1) })

const noteSchema = z
  .string()
  .trim()
  .max(LIMITS.entryNote, { message: `备注最多 ${LIMITS.entryNote} 个字` })
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()

export const createEntryInputSchema = z.object({
  categoryId: z.string().min(1),
  startAt: z.number().int().finite(),
  endAt: z.number().int().finite(),
  note: noteSchema.optional()
})

export const updateEntryInputSchema = z
  .object({
    categoryId: z.string().min(1).optional(),
    startAt: z.number().int().finite().optional(),
    endAt: z.number().int().finite().optional(),
    note: noteSchema.optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: '没有需要修改的内容' })

export const entryIdSchema = z.object({ id: z.string().min(1) })

export const horizonKeySchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9_-]*$/, { message: '无效的系统标识' })

// Empty string clears the date; `undefined` means "field omitted" so partial
// updates never wipe a date that the caller did not touch.
const optionalTargetDate = z
  .union([dateKeySchema, z.literal(''), z.null()])
  .transform((value) => (value === '' ? null : value))
  .optional()

export const createCommitmentInputSchema = z.object({
  horizonKey: horizonKeySchema,
  title: trimmedString(LIMITS.commitmentTitle),
  details: z
    .string()
    .trim()
    .max(LIMITS.commitmentDetails)
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional(),
  targetDate: optionalTargetDate
})

export const updateCommitmentInputSchema = z
  .object({
    title: trimmedString(LIMITS.commitmentTitle).optional(),
    details: z
      .string()
      .trim()
      .max(LIMITS.commitmentDetails)
      .transform((value) => (value.length === 0 ? null : value))
      .nullable()
      .optional(),
    targetDate: optionalTargetDate,
    done: z.boolean().optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: '没有需要修改的内容' })

export const commitmentIdSchema = z.object({ id: z.string().min(1) })

export const listCommitmentsInputSchema = z.object({
  horizonKey: horizonKeySchema
})

export const baseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine(
    (value) => {
      try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:'
      } catch {
        return false
      }
    },
    { message: 'Base URL 应是 http(s) 地址' }
  )
  .transform((value) => value.replace(/\/+$/, ''))

export const saveAiSettingsInputSchema = z
  .object({
    apiKey: z.string().trim().min(1).max(400).optional(),
    baseUrl: baseUrlSchema.optional(),
    model: trimmedString(100).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: '没有需要保存的内容' })

export const generateReportInputSchema = rangeQuerySchema.and(
  z.object({
    includeCommitments: z.boolean().optional().default(false)
  })
)

export const reportIdSchema = z.object({ id: z.string().min(1) })

export const listReportsInputSchema = z.object({
  limit: z.number().int().min(1).max(100).optional()
})

export const reminderTimeSchema = z
  .string()
  .refine(isValidReminderTime, { message: '提醒时间格式应为 HH:mm' })

export const updatePrefsInputSchema = z
  .object({
    autoLaunch: z.boolean().optional(),
    reminderEnabled: z.boolean().optional(),
    reminderTime: reminderTimeSchema.optional(),
    soundEnabled: z.boolean().optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: '没有需要修改的内容' })

export const snoozeInputSchema = z.object({
  minutes: z.number().int().min(1).max(120).optional()
})

export const emptyInputSchema = z.undefined().or(z.object({}).strict())

export const aiReportContentSchema = z.object({
  summary: z.string().trim().min(1).max(800),
  observations: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(100),
        detail: z.string().trim().min(1).max(700),
        evidence: z.string().trim().min(1).max(300)
      })
    )
    .min(1)
    .max(6),
  suggestions: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(100),
        action: z.string().trim().min(1).max(700),
        reason: z.string().trim().min(1).max(500)
      })
    )
    .min(1)
    .max(6),
  reflectionQuestion: z.string().trim().min(1).max(300)
})

export type CreateCategoryInput = z.infer<typeof createCategoryInputSchema>
export type UpdateCategoryInput = z.infer<typeof updateCategoryInputSchema>
export type CreateEntryInput = z.infer<typeof createEntryInputSchema>
export type UpdateEntryInput = z.infer<typeof updateEntryInputSchema>
export type CreateCommitmentInput = z.infer<typeof createCommitmentInputSchema>
export type UpdateCommitmentInput = z.infer<typeof updateCommitmentInputSchema>
export type SaveAiSettingsInput = z.infer<typeof saveAiSettingsInputSchema>
export type GenerateReportInput = z.infer<typeof generateReportInputSchema>
export type UpdatePrefsInput = z.infer<typeof updatePrefsInputSchema>
