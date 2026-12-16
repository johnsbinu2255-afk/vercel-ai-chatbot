import 'server-only'

import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'

import { toTemplate, type WaTemplate } from '@/lib/whatsapp/templates'
import { describeError } from '@/lib/whatsapp/webhook'

/** Settings from the environment. None of these may start with NEXT_PUBLIC_: they are secrets. */
export function waConfig() {
  return {
    token: process.env.WHATSAPP_ACCESS_TOKEN ?? '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
    businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '',
    appSecret: process.env.WHATSAPP_APP_SECRET ?? '',
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN ?? '',
    version: process.env.WHATSAPP_API_VERSION || 'v26.0',
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  }
}

export type WaConfig = ReturnType<typeof waConfig>

/** Which settings are filled in (never their values). */
export function configured(cfg: WaConfig) {
  return {
    accessToken: !!cfg.token,
    phoneNumberId: !!cfg.phoneNumberId,
    businessAccountId: !!cfg.businessAccountId,
    appSecret: !!cfg.appSecret,
    verifyToken: !!cfg.verifyToken,
    serviceRoleKey: !!cfg.serviceKey
  }
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  })
}

/**
 * The signed-in shop member making this request, checked by the database from
 * their session, or null.
 */
export async function getMember(): Promise<{ email: string; role: 'owner' | 'staff' } | null> {
  const supabase = createRouteHandlerClient({ cookies })
  const { data, error } = await supabase.rpc('shop_me')
  const me = data as any
  if (error || !me?.role || !me?.email) return null
  return { email: String(me.email), role: me.role }
}

/**
 * A database client with the service role key: it skips row level security,
 * so only this server uses it, to record WhatsApp messages.
 */
export function serviceDb(cfg: WaConfig) {
  if (!cfg.supabaseUrl || !cfg.serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set')
  return createClient(cfg.supabaseUrl, cfg.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
}

export class GraphError extends Error {
  constructor(message: string, readonly code: number | null, readonly status: number) {
    super(message)
  }
}

/** A call to Meta's Graph API with the WhatsApp access token. */
export async function graph(cfg: WaConfig, path: string, init: RequestInit = {}) {
  const res = await fetch(`https://graph.facebook.com/${cfg.version}/${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${cfg.token}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers
    },
    cache: 'no-store'
  })
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (!res.ok || body?.error) {
    const e = body?.error
    throw new GraphError(e ? describeError(e) : `WhatsApp API error ${res.status}`, e?.code ?? null, res.status)
  }
  return body
}

/** Turns WhatsApp's error codes into advice for the shop. */
export function friendlyGraphError(e: unknown) {
  if (!(e instanceof GraphError)) return e instanceof Error ? e.message : String(e)
  switch (e.code) {
    case 131047:
      return 'More than 24 hours have passed since the customer last wrote. Send a template instead.'
    case 131026:
      return 'This message could not be delivered. The number may not be on WhatsApp.'
    case 131030:
      return 'This number is not in your test list. Add it in Meta, or finish setting up your business phone number.'
    case 132001:
      return 'That template does not exist or is not approved for this language.'
    case 131056:
      return 'Too many messages to this customer in a short time. Wait a little and try again.'
    case 190:
      return 'The WhatsApp access token has expired or is wrong. Ask the owner to update it.'
    case 131031:
    case 368:
      return 'Meta has restricted this WhatsApp account. Check WhatsApp Manager for details.'
    default:
      return e.message
  }
}

/** Approved templates this app can send, from WhatsApp Manager. */
export async function fetchTemplates(cfg: WaConfig): Promise<WaTemplate[]> {
  if (!cfg.businessAccountId) return []
  const out: WaTemplate[] = []
  let path: string | null =
    `${cfg.businessAccountId}/message_templates?fields=name,language,status,category,components,parameter_format&limit=200`
  for (let page = 0; path && page < 5; page++) {
    const res: any = await graph(cfg, path)
    for (const raw of res?.data ?? []) {
      const t = toTemplate(raw)
      if (t) out.push(t)
    }
    const next: string | undefined = res?.paging?.next
    path = next ? next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '') : null
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language))
}
