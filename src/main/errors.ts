import { ZodError } from 'zod'
import type { AppErrorPayload, ErrorCode } from '@shared/types'

export class AppError extends Error {
  readonly code: ErrorCode
  readonly details?: unknown

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.details = details
  }
}

export function toErrorPayload(error: unknown): AppErrorPayload {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {})
    }
  }
  if (error instanceof ZodError) {
    return {
      code: 'VALIDATION',
      message: error.issues[0]?.message ?? '输入内容不符合要求',
      details: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message
      }))
    }
  }
  console.error('[reflect] unexpected error:', error)
  return { code: 'INTERNAL', message: '发生了意外错误，请稍后再试。' }
}
