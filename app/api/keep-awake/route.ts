import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// Vercel calls this once a day (see vercel.json) so the free Supabase database
// never pauses for inactivity. shop_ping reads nothing from the shop.
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) {
    return NextResponse.json({ ok: false, error: 'Supabase is not configured' }, { status: 500 })
  }
  try {
    const res = await fetch(`${url}/rest/v1/rpc/shop_ping`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: '{}',
      cache: 'no-store'
    })
    return NextResponse.json({ ok: res.ok, status: res.status }, { status: res.ok ? 200 : 502 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
