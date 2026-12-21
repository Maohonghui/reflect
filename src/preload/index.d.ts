import type { ReflectApi } from '../shared/api'

declare global {
  interface Window {
    reflect: ReflectApi
  }
}

export {}
