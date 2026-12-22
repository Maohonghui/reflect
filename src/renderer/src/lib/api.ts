import type { AppErrorPayload, ErrorCode, Result } from '@shared/types'

export class ApiError extends Error {
  readonly code: ErrorCode
  readonly details: unknown

  constructor(payload: AppErrorPayload) {
    super(payload.message)
    this.name = 'ApiError'
    this.code = payload.code
    this.details = payload.details
  }
}

/** Unwrap the IPC Result envelope, turning failures into thrown ApiError values. */
export function unwrap<T>(promise: Promise<Result<T>>): Promise<T>
export function unwrap<T>(result: Result<T>): Promise<T>
export async function unwrap<T>(input: Promise<Result<T>> | Result<T>): Promise<T> {
  const result = await input
  if (!result.ok) throw new ApiError(result.error)
  return result.data
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return '操作没有成功，请稍后再试一次。'
}

export function isApiError(error: unknown, code?: ErrorCode): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code)
}
