import type { SystemCleanerApi } from './index'

declare global {
  interface Window {
    systemCleaner: SystemCleanerApi
  }
}
