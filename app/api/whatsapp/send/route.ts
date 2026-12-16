import {
  fetchTemplates,
  friendlyGraphError,
  getMember,
  graph,
  json,
  serviceDb,
  waConfig
} from '@/lib/whatsapp/server'
import { templateComponents, templateText } from '@/lib/whatsapp/templates'

export const dynamic = 'force-dynamic'

const WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * Sends a WhatsApp message for the signed-in team member and records it with
 * their email, so the owner can see who said what.
 *
 * Body: { chatId, text } for a normal reply (only within 24 hours of the
 * customer's last message), or { chatId, template: { name, language, values } }.
 */
export async function POST(req: Request) {
  const member = await getMember()
  if (!member) return json({ error: 'Please sign in again.' }, 401)

  const cfg = waConfig()
  if (!cfg.token || !cfg.phoneNumberId || !cfg.serviceKey) {
    return json({ error: 'WhatsApp is not connected yet. The owner can set it up: see Settings → WhatsApp.' }, 503)
  }

  let input: any
  try {
    input = await req.json()
  } catch {
    return json({ error: 'Bad request' }, 400)
  }
  const chatId = String(input?.chatId ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(chatId)) return json({ error: 'Chat not found' }, 404)

  const db = serviceDb(cfg)
  const { data: chat, error: chatError } = await db
    .from('wa_chats')
    .select('id, wa_id, last_inbound_at')
    .eq('id', chatId)
    .maybeSingle()
  if (chatError) return json({ error: chatError.message }, 500)
  if (!chat) return json({ error: 'Chat not found' }, 404)

  let type: 'text' | 'template'
  let body: string
  let message: Record<string, unknown>

  if (input?.template) {
    const name = String(input.template.name ?? '')
    const language = String(input.template.language ?? '')
    const values: Record<string, string> = {}
    for (const [k, v] of Object.entries(input.template.values ?? {})) values[k] = String(v ?? '').trim()

    // Use Meta's copy of the template, so the record shows exactly what the customer got.
    let templates
    try {
      templates = await fetchTemplates(cfg)
    } catch (e) {
      return json({ error: friendlyGraphError(e) }, 502)
    }
    const t = templates.find(x => x.name === name && x.language === language)
    if (!t) return json({ error: 'That template is not approved, or this app cannot send it.' }, 400)
    const missing = t.params.filter(p => !values[p])
    if (missing.length) return json({ error: `Fill in: ${missing.map(p => `{{${p}}}`).join(', ')}` }, 400)

    type = 'template'
    body = templateText(t, values)
    const components = templateComponents(t, values)
    message = {
      type: 'template',
      template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) }
    }
  } else {
    body = String(input?.text ?? '').trim()
    if (!body) return json({ error: 'Type a message' }, 400)
    if (body.length > 4096) return json({ error: 'The message is too long (4096 characters at most).' }, 400)
    const last = chat.last_inbound_at ? new Date(chat.last_inbound_at).getTime() : 0
    if (Date.now() - last >= WINDOW_MS) {
      return json(
        {
          error: last
            ? 'More than 24 hours have passed since the customer last wrote. Send a template instead.'
            : 'This customer has not written to you yet. Start with a template.',
          needsTemplate: true
        },
        409
      )
    }
    type = 'text'
    message = { type: 'text', text: { body, preview_url: true } }
  }

  let wamid = ''
  let failure = ''
  try {
    const res = await graph(cfg, `${cfg.phoneNumberId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: chat.wa_id, ...message })
    })
    wamid = String(res?.messages?.[0]?.id ?? '')
    if (!wamid) failure = 'WhatsApp did not accept the message'
  } catch (e) {
    failure = friendlyGraphError(e)
  }

  // Failed tries are recorded too: the owner sees them in Staff activity.
  const { data: id, error: saveError } = await db.rpc('wa_record_sent', {
    p: { chat_id: chat.id, wamid: wamid || null, type, body, sent_by: member.email, error: failure }
  })
  if (saveError) {
    console.error('WhatsApp send: could not record', saveError)
    if (!failure) return json({ error: 'Sent, but could not be saved: ' + saveError.message }, 500)
  }

  if (failure) return json({ error: failure }, 502)
  return json({ ok: true, id, wamid })
}
