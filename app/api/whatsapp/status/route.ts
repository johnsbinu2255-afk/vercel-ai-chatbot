import { configured, friendlyGraphError, getMember, graph, json, waConfig } from '@/lib/whatsapp/server'

export const dynamic = 'force-dynamic'

/**
 * Is WhatsApp connected? Says which settings are filled in (never their values).
 * With ?live=1 (owner only) it also asks Meta for the business phone number.
 */
export async function GET(req: Request) {
  const member = await getMember()
  if (!member) return json({ error: 'Please sign in again.' }, 401)
  const cfg = waConfig()
  const has = configured(cfg)
  const ready = has.accessToken && has.phoneNumberId && has.serviceRoleKey
  const out: Record<string, unknown> = { ready, configured: has }

  if (new URL(req.url).searchParams.get('live') && member.role === 'owner' && has.accessToken && has.phoneNumberId) {
    try {
      out.phone = await graph(cfg, `${cfg.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`)
    } catch (e) {
      out.error = friendlyGraphError(e)
    }
  }
  return json(out)
}
