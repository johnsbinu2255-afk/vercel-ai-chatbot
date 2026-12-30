import { supabase } from '@/lib/shop/api'

export interface TeamMember {
  email: string
  name: string
  role: 'owner' | 'staff'
}

export interface Activity {
  id: number
  at: string
  actor: string
  /** 'chat' only appears on older entries, from when the app had WhatsApp chats. */
  kind: 'bill' | 'stock' | 'product' | 'customer' | 'udhaar' | 'job' | 'quote' | 'chat' | 'team' | 'attendance' | 'salary'
  summary: string
  ref: string
}

export interface PersonStats extends TeamMember {
  last_seen_at: string | null
  last_action_at: string | null
  bills: number
  sales: number
  collected: number
  actions: number
}

export interface TeamStats {
  people: PersonStats[]
}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data
}

const toNum = (v: unknown) => Number(v) || 0

/** Everyone in the shop, owner first. */
export async function loadTeam(): Promise<TeamMember[]> {
  return (check(await supabase().rpc('shop_team')) as any) ?? []
}

/** Notes when this person last opened the app, for the owner's Staff activity screen. */
export async function markSeen() {
  await supabase().rpc('shop_seen')
}

/** Owner only: what each person did between two times. */
export async function teamStats(from: number, to: number): Promise<TeamStats> {
  const r: any = check(
    await supabase().rpc('shop_team_stats', {
      p_from: new Date(from).toISOString(),
      p_to: new Date(to).toISOString()
    })
  )
  return {
    people: (r?.people ?? []).map((p: any) => ({
      email: p.email,
      name: p.name,
      role: p.role,
      last_seen_at: p.last_seen_at ?? null,
      last_action_at: p.last_action_at ?? null,
      bills: toNum(p.bills),
      sales: toNum(p.sales),
      collected: toNum(p.collected),
      actions: toNum(p.actions)
    }))
  }
}

/** Owner only: the activity diary, newest first. */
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
