import { fetchTemplates, friendlyGraphError, getMember, json, waConfig } from '@/lib/whatsapp/server'

export const dynamic = 'force-dynamic'

/** Approved templates from WhatsApp Manager that this app can send. */
export async function GET() {
  if (!(await getMember())) return json({ error: 'Please sign in again.' }, 401)
  const cfg = waConfig()
  if (!cfg.token || !cfg.businessAccountId) {
    return json({ templates: [], error: 'Templates need WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID.' })
  }
  try {
    return json({ templates: await fetchTemplates(cfg) })
  } catch (e) {
    return json({ templates: [], error: friendlyGraphError(e) }, 502)
  }
}
