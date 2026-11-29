export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const k = 1024
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), units.length - 1)
  const val = bytes / Math.pow(k, i)
  const d = i === 0 ? 0 : val >= 100 ? 0 : decimals
  return `${val.toFixed(d)} ${units[i]}`
}

export function formatCount(count: number): string {
  if (!Number.isFinite(count)) return '0'
  return Math.round(count).toLocaleString('en-US')
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)} s`
  const min = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return `${min}m ${rem}s`
}

export function formatDaysAgo(days: number): string {
  if (days < 1) return 'Today'
  if (days === 1) return '1 day ago'
  if (days < 30) return `${Math.floor(days)} days ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months} mo ago`
  const years = (days / 365).toFixed(1)
  return `${years} yr ago`
}

export function formatDateTime(isoOrMs: string | number): string {
  const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}
