/**
 * Reading what Meta sends to the webhook. Server only (uses Node's crypto),
 * but no secrets live here, so it can be tested on its own.
 *
 * One webhook call can carry several customer messages and several delivery
 * receipts ("statuses") for messages the shop sent.
 */
import { createHmac, timingSafeEqual } from 'crypto'

export interface InboundMessage {
  wa_id: string
  profile_name: string
  wamid: string
  type: string
  body: string
  media_id: string
  media_mime: string
  file_name: string
  /** WhatsApp's unix time, in seconds, as a string. */
  ts: string
}

export interface StatusUpdate {
  wamid: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  error: string
}

/**
 * Meta signs every webhook call with the app secret: the X-Hub-Signature-256
 * header is "sha256=" + HMAC-SHA256 of the raw request body. Checking it proves
 * the call came from Meta and wasn't changed on the way.
 */
export function verifySignature(raw: Buffer, header: string | null, appSecret: string) {
  if (!appSecret || !header || !header.startsWith('sha256=')) return false
  const expected = Buffer.from(createHmac('sha256', appSecret).update(raw).digest('hex'), 'utf8')
  const got = Buffer.from(header.slice('sha256='.length).trim().toLowerCase(), 'utf8')
  return got.length === expected.length && timingSafeEqual(got, expected)
}

/** "Message failed (131047): Re-engagement message …" from a WhatsApp error object. */
export function describeError(e: any): string {
  if (!e) return ''
  const text = [e.title, e.message, e.error_data?.details]
    .filter((x: unknown, i: number, all: unknown[]) => typeof x === 'string' && x && all.indexOf(x) === i)
    .join(': ')
  return (e.code ? `(${e.code}) ` : '') + (text || 'Unknown error')
}

const MEDIA = ['image', 'video', 'audio', 'document', 'sticker']
const STATUSES = ['sent', 'delivered', 'read', 'failed']

function toInbound(m: any, names: Record<string, string>): InboundMessage | null {
  const from = String(m?.from ?? '')
  // Only phone-number senders can be saved and answered by number.
  if (!/^\d{8,20}$/.test(from) || !m?.id) return null
  const out: InboundMessage = {
    wa_id: from,
    profile_name: names[from] ?? '',
    wamid: String(m.id),
    type: String(m.type || 'unsupported'),
    body: '',
    media_id: '',
    media_mime: '',
    file_name: '',
    ts: String(m.timestamp ?? '')
  }

  if (MEDIA.includes(out.type)) {
    const media = m[out.type] ?? {}
    out.media_id = String(media.id ?? '')
    out.media_mime = String(media.mime_type ?? '')
    out.body = String(media.caption ?? '')
    out.file_name = String(media.filename ?? '')
    return out
  }

  switch (out.type) {
    case 'text':
      out.body = String(m.text?.body ?? '')
      break
    case 'location': {
      const l = m.location ?? {}
      const place = [l.name, l.address].filter(Boolean).join(', ')
      const link = l.latitude !== undefined ? `https://maps.google.com/?q=${l.latitude},${l.longitude}` : ''
      out.body = [place, link].filter(Boolean).join('\n')
      break
    }
    case 'contacts':
      out.body = (m.contacts ?? [])
        .map((c: any) =>
          [c?.name?.formatted_name, (c?.phones ?? []).map((p: any) => p?.phone).filter(Boolean).join(', ')]
            .filter(Boolean)
            .join(': ')
        )
        .join('\n')
      break
    case 'button':
      // The customer tapped a quick-reply button on a template.
      out.body = String(m.button?.text ?? '')
      break
    case 'interactive': {
      const i = m.interactive ?? {}
      out.body = String(i.button_reply?.title ?? i.list_reply?.title ?? i.nfm_reply?.body ?? '')
      break
    }
    case 'reaction':
      // An empty emoji means the customer took their reaction back: nothing to save.
      if (!m.reaction?.emoji) return null
      out.body = String(m.reaction.emoji)
      break
    case 'order':
      out.body = `Order: ${(m.order?.product_items ?? []).length} item(s)`
      break
    default:
      out.type = 'unsupported'
      out.body = String(m.errors?.[0]?.title ?? 'This message type is not supported. Open WhatsApp on the phone to see it.')
  }
  return out
}

/**
 * The customer messages and delivery receipts in a webhook call. Changes for
 * another phone number of the same WhatsApp Business account are skipped.
 */
export function parseWebhook(payload: any, phoneNumberId?: string) {
  const messages: InboundMessage[] = []
  const statuses: StatusUpdate[] = []
  if (payload?.object !== 'whatsapp_business_account') return { messages, statuses }

  for (const entry of payload.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      if (change?.field !== 'messages') continue
      const v = change.value ?? {}
      const forNumber = v.metadata?.phone_number_id
      if (phoneNumberId && forNumber && String(forNumber) !== String(phoneNumberId)) continue

      const names: Record<string, string> = {}
      for (const c of v.contacts ?? []) {
        if (c?.wa_id) names[String(c.wa_id)] = String(c.profile?.name ?? '')
      }
      for (const m of v.messages ?? []) {
        const msg = toInbound(m, names)
        if (msg) messages.push(msg)
      }
      for (const s of v.statuses ?? []) {
        if (!s?.id || !STATUSES.includes(s.status)) continue
        statuses.push({ wamid: String(s.id), status: s.status, error: describeError(s.errors?.[0]) })
      }
    }
  }
  return { messages, statuses }
}
