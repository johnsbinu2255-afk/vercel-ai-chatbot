import { json, serviceDb, waConfig } from '@/lib/whatsapp/server'
import { parseWebhook, verifySignature } from '@/lib/whatsapp/webhook'

export const dynamic = 'force-dynamic'

/**
 * Meta checks the webhook once when you save it in the app dashboard: it sends
 * the verify token you typed there, and expects the "challenge" back.
 */
export async function GET(req: Request) {
  const cfg = waConfig()
  const url = new URL(req.url)
  const mode = url.searchParams.get('hub.mode')
  const token = url.searchParams.get('hub.verify_token')
  const challenge = url.searchParams.get('hub.challenge') ?? ''
  if (mode === 'subscribe' && cfg.verifyToken && token === cfg.verifyToken) {
    return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain' } })
  }
  return new Response('Forbidden', { status: 403 })
}

/** Customer messages and delivery receipts. */
export async function POST(req: Request) {
  const cfg = waConfig()
  if (!cfg.appSecret) {
    console.error('WhatsApp webhook: WHATSAPP_APP_SECRET is not set, so calls cannot be checked')
    return json({ error: 'not configured' }, 503)
  }

  const raw = Buffer.from(await req.arrayBuffer())
  if (!verifySignature(raw, req.headers.get('x-hub-signature-256'), cfg.appSecret)) {
    return json({ error: 'bad signature' }, 401)
  }

  let payload: unknown
  try {
    payload = JSON.parse(raw.toString('utf8'))
  } catch {
    return json({ error: 'bad json' }, 400)
  }

  const { messages, statuses } = parseWebhook(payload, cfg.phoneNumberId)
  if (!messages.length && !statuses.length) return json({ ok: true })

  try {
    const db = serviceDb(cfg)
    for (const m of messages) {
      const { error } = await db.rpc('wa_receive', { p: m })
      if (error) throw new Error(error.message)
    }
    for (const s of statuses) {
      const { error } = await db.rpc('wa_set_status', { p_wamid: s.wamid, p_status: s.status, p_error: s.error })
      if (error) throw new Error(error.message)
    }
  } catch (e) {
    // Answering with an error makes Meta send this call again later. Saving is
    // safe to repeat: a message that is already saved is skipped.
    console.error('WhatsApp webhook: could not save', e)
    return json({ error: 'could not save' }, 500)
  }

  return json({ ok: true })
}
