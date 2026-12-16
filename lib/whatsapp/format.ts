import type { Customer } from '@/lib/shop/types'
import type { WaChat } from '@/lib/whatsapp/api'

export const WINDOW_MS = 24 * 60 * 60 * 1000

/** How long free replies are still allowed (ms); 0 when only templates can be sent. */
export function windowLeft(chat: Pick<WaChat, 'last_inbound_at'>, now = Date.now()) {
  if (!chat.last_inbound_at) return 0
  return Math.max(0, new Date(chat.last_inbound_at).getTime() + WINDOW_MS - now)
}

export function chatName(chat: WaChat, customer?: Customer) {
  return customer?.name || chat.profile_name || '+' + chat.wa_id
}

/** +91 98765 43210 for Indian numbers, +<digits> otherwise. */
export function prettyPhone(waId: string) {
  if (/^91\d{10}$/.test(waId)) return `+91 ${waId.slice(2, 7)} ${waId.slice(7)}`
  return '+' + waId
}

/** "5 min", "2 h 10 min", "3 days". */
export function duration(ms: number) {
  const min = Math.max(0, Math.round(ms / 60000))
  if (min < 1) return 'under a minute'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
  const d = Math.round(h / 24)
  return d === 1 ? '1 day' : `${d} days`
}

export function ago(t: string | null | undefined, now = Date.now()) {
  if (!t) return 'never'
  const ms = now - new Date(t).getTime()
  return ms < 60000 ? 'just now' : duration(ms) + ' ago'
}

/** Time for the chat list: 10:42 today, "Mon" this week, else 12 Dec. */
export function listTime(t: string | null) {
  if (!t) return ''
  const d = new Date(t)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
  }
  if (now.getTime() - d.getTime() < 6 * 864e5) return d.toLocaleDateString('en-IN', { weekday: 'short' })
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

export function clock(t: string) {
  return new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
}

export function dayLabel(t: string) {
  const d = new Date(t)
  const now = new Date()
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (d.toDateString() === now.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}
