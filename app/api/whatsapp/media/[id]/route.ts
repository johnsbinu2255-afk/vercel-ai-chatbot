import { getMember, graph, serviceDb, waConfig } from '@/lib/whatsapp/server'

export const dynamic = 'force-dynamic'

/**
 * Photos, voice notes and documents customers send. WhatsApp only gives a media
 * id; downloading it needs the access token, so the server fetches it for
 * signed-in team members. Media stays downloadable for 30 days.
 */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!(await getMember())) return new Response('Please sign in again.', { status: 401 })
  const cfg = waConfig()
  const id = String(params.id ?? '')
  if (!/^\d{1,40}$/.test(id) || !cfg.token) return new Response('Not found', { status: 404 })

  // Only media that a customer sent to this shop.
  const { data } = await serviceDb(cfg).from('wa_messages').select('id').eq('media_id', id).limit(1)
  if (!data?.length) return new Response('Not found', { status: 404 })

  try {
    const info: any = await graph(cfg, id)
    const file = await fetch(String(info?.url ?? ''), {
      headers: { authorization: `Bearer ${cfg.token}` },
      cache: 'no-store'
    })
    if (!file.ok || !file.body) return new Response('Media is no longer available', { status: 410 })
    return new Response(file.body, {
      headers: {
        'content-type': String(info?.mime_type || file.headers.get('content-type') || 'application/octet-stream'),
        'cache-control': 'private, max-age=86400',
        'x-content-type-options': 'nosniff'
      }
    })
  } catch {
    return new Response('Media is no longer available', { status: 410 })
  }
}
