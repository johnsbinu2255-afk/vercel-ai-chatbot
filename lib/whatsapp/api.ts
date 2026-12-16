import { supabase } from '@/lib/shop/api'
import type { WaTemplate } from '@/lib/whatsapp/templates'

export interface WaChat {
  id: string
  wa_id: string
  profile_name: string
  customer_id: string | null
  assigned_to: string | null
  status: 'open' | 'closed'
  unread: number
  last_message_at: string | null
  last_preview: string
  last_direction: 'in' | 'out' | null
  last_inbound_at: string | null
  created_at: string
}

export interface WaMessage {
  id: number
  chat_id: string
  wamid: string | null
  direction: 'in' | 'out' | 'note'
  type: string
  body: string
  media_id: string
  media_mime: string
  file_name: string
  status: 'received' | 'sent' | 'delivered' | 'read' | 'failed' | 'note'
  error: string
  sent_by: string
  sent_at: string
}

export interface TeamMember {
  email: string
  name: string
  role: 'owner' | 'staff'
}

export interface QuickReply {
  id: number
  title: string
  body: string
}

export interface Activity {
  id: number
  at: string
  actor: string
  kind: 'bill' | 'stock' | 'product' | 'customer' | 'udhaar' | 'job' | 'quote' | 'chat' | 'team'
  summary: string
  ref: string
}

export interface PersonStats extends TeamMember {
  last_seen_at: string | null
  last_action_at: string | null
  wa_sent: number
  wa_failed: number
  notes: number
  chats: number
  replies: number
  reply_secs: number | null
  open_chats: number
  waiting_chats: number
  bills: number
  sales: number
  collected: number
  actions: number
}

export interface TeamStats {
  people: PersonStats[]
  waiting: number
  unassigned_waiting: number
  oldest_waiting_at: string | null
}

export interface WaStatus {
  ready: boolean
  configured: Record<string, boolean>
  phone?: { display_phone_number?: string; verified_name?: string; quality_rating?: string }
  error?: string
}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data
}

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    cache: 'no-store'
  })
  let body: any = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`)
  return body
}

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------

export async function loadTeam(): Promise<TeamMember[]> {
  return (check(await supabase().rpc('shop_team')) as any) ?? []
}

/** Notes when this person last opened the app, for the owner's Staff activity screen. */
export async function markSeen() {
  await supabase().rpc('shop_seen')
}

// ---------------------------------------------------------------------------
// Chats
// ---------------------------------------------------------------------------

export async function loadChats(): Promise<WaChat[]> {
  return check(
    await supabase()
      .from('wa_chats')
      .select('*')
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(500)
  ) as WaChat[]
}

export async function loadChat(id: string): Promise<WaChat | null> {
  return check(await supabase().from('wa_chats').select('*').eq('id', id).maybeSingle()) as WaChat | null
}

/** The newest messages of a chat, oldest first. */
export async function loadMessages(chatId: string, limit = 300): Promise<WaMessage[]> {
  const rows = check(
    await supabase()
      .from('wa_messages')
      .select('*')
      .eq('chat_id', chatId)
      .order('sent_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit)
  ) as WaMessage[]
  return rows.reverse()
}

/** Chats that are open with unread messages, and open chats where the customer is waiting for a reply. */
export async function chatCounts(): Promise<{ unread: number; waiting: number }> {
  const rows = check(
    await supabase().from('wa_chats').select('unread, last_direction').eq('status', 'open').limit(1000)
  ) as { unread: number; last_direction: string | null }[]
  return {
    unread: rows.filter(r => r.unread > 0).length,
    waiting: rows.filter(r => r.last_direction === 'in').length
  }
}

export async function chatForCustomer(customerId: string): Promise<string> {
  return check(await supabase().rpc('wa_chat_for_customer', { p_customer: customerId })) as unknown as string
}

export async function assignChat(chatId: string, email: string | null) {
  check(await supabase().rpc('wa_assign', { p_chat: chatId, p_to: email ?? '' }))
}

export async function setChatStatus(chatId: string, status: 'open' | 'closed') {
  check(await supabase().rpc('wa_set_chat_status', { p_chat: chatId, p_status: status }))
}

export async function markRead(chatId: string) {
  check(await supabase().rpc('wa_mark_read', { p_chat: chatId }))
}

export async function addNote(chatId: string, body: string) {
  check(await supabase().rpc('wa_add_note', { p_chat: chatId, p_body: body }))
}

export async function linkCustomer(chatId: string, customerId: string | null) {
  check(await supabase().rpc('wa_link_customer', { p_chat: chatId, p_customer: customerId }))
}

export async function sendText(chatId: string, text: string) {
  return api('/api/whatsapp/send', { method: 'POST', body: JSON.stringify({ chatId, text }) })
}

export async function sendTemplate(chatId: string, t: WaTemplate, values: Record<string, string>) {
  return api('/api/whatsapp/send', {
    method: 'POST',
    body: JSON.stringify({ chatId, template: { name: t.name, language: t.language, values } })
  })
}

export async function loadTemplates(): Promise<{ templates: WaTemplate[]; error?: string }> {
  return api('/api/whatsapp/templates')
}

export async function waStatus(live = false): Promise<WaStatus> {
  return api('/api/whatsapp/status' + (live ? '?live=1' : ''))
}

/** Calls onChange when chats or messages change (Supabase Realtime). Returns a function that stops listening. */
export function watchChats(onChange: () => void, chatId?: string) {
  const sb = supabase()
  const channel = sb
    .channel('wa-' + (chatId ?? 'all') + '-' + Math.random().toString(36).slice(2))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'wa_chats', ...(chatId ? { filter: `id=eq.${chatId}` } : {}) }, onChange)
  if (chatId) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'wa_messages', filter: `chat_id=eq.${chatId}` }, onChange)
  }
  channel.subscribe()
  return () => {
    sb.removeChannel(channel)
  }
}

// ---------------------------------------------------------------------------
// Quick replies
// ---------------------------------------------------------------------------

export async function loadQuickReplies(): Promise<QuickReply[]> {
  return check(await supabase().from('wa_quick_replies').select('id, title, body').order('title')) as QuickReply[]
}

export async function addQuickReply(title: string, body: string) {
  check(await supabase().from('wa_quick_replies').insert({ title: title.trim(), body: body.trim() }))
}

export async function deleteQuickReply(id: number) {
  check(await supabase().from('wa_quick_replies').delete().eq('id', id))
}

// ---------------------------------------------------------------------------
// Owner: staff activity
// ---------------------------------------------------------------------------

const toNum = (v: unknown) => Number(v) || 0

export async function teamStats(from: number, to: number): Promise<TeamStats> {
  const r: any = check(
    await supabase().rpc('shop_team_stats', {
      p_from: new Date(from).toISOString(),
      p_to: new Date(to).toISOString()
    })
  )
  return {
    waiting: toNum(r?.waiting),
    unassigned_waiting: toNum(r?.unassigned_waiting),
    oldest_waiting_at: r?.oldest_waiting_at ?? null,
    people: (r?.people ?? []).map((p: any) => ({
      ...p,
      reply_secs: p.reply_secs === null || p.reply_secs === undefined ? null : toNum(p.reply_secs),
      sales: toNum(p.sales),
      collected: toNum(p.collected)
    }))
  }
}

export async function loadActivity(opts: { from: number; to: number; actor?: string; before?: number; limit?: number }) {
  let q = supabase()
    .from('shop_activity')
    .select('*')
    .gte('at', new Date(opts.from).toISOString())
    .lt('at', new Date(opts.to).toISOString())
    .order('id', { ascending: false })
    .limit(opts.limit ?? 100)
  if (opts.actor) q = q.eq('actor', opts.actor)
  if (opts.before) q = q.lt('id', opts.before)
  return check(await q) as Activity[]
}
