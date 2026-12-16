/**
 * WhatsApp message templates.
 *
 * More than 24 hours after a customer's last message, WhatsApp only lets a
 * business send templates: messages written in advance and approved by Meta in
 * WhatsApp Manager. A template's body can have blanks such as {{1}} or
 * {{customer_name}} that are filled in for each customer.
 *
 * This file has no secrets, so both the server and the browser use it.
 */

export interface WaTemplate {
  name: string
  language: string
  category: string
  header: string
  body: string
  footer: string
  /** The blanks in the body, in the order WhatsApp expects them. */
  params: string[]
  /** true for {{customer_name}} style blanks, false for {{1}} style. */
  named: boolean
}

const BLANK = /{{\s*([A-Za-z0-9_]+)\s*}}/g

/** Blanks in a template text, each once. Numbered blanks come back sorted: 1, 2, 3. */
export function placeholders(text: string): string[] {
  const seen: string[] = []
  for (const m of Array.from(String(text || '').matchAll(BLANK))) {
    if (!seen.includes(m[1])) seen.push(m[1])
  }
  if (seen.every(p => /^\d+$/.test(p))) seen.sort((a, b) => Number(a) - Number(b))
  return seen
}

/** The template text with its blanks filled in; blanks without a value stay as they are. */
export function fillTemplate(text: string, values: Record<string, string>) {
  return String(text || '').replace(BLANK, (whole, key: string) => {
    const v = values[key]
    return v === undefined || v === '' ? whole : v
  })
}

/** The full text of a template as the customer will read it. */
export function templateText(t: WaTemplate, values: Record<string, string>) {
  return [t.header, fillTemplate(t.body, values), t.footer].filter(Boolean).join('\n\n')
}

/**
 * Turns a template from Meta's Graph API into a WaTemplate, or null when this
 * app can't send it: only approved templates whose blanks are all in the body.
 * (Templates with a photo or document header, a blank in the header, or a
 * button that needs a value, e.g. a one-time code, are left out.)
 */
export function toTemplate(raw: any): WaTemplate | null {
  if (!raw || raw.status !== 'APPROVED' || !raw.name) return null
  const parts: any[] = Array.isArray(raw.components) ? raw.components : []
  const find = (type: string) => parts.find(c => String(c?.type).toUpperCase() === type)
  const header = find('HEADER')
  const body = find('BODY')
  const footer = find('FOOTER')
  const buttons = find('BUTTONS')

  if (!body?.text) return null
  if (header) {
    if (String(header.format || 'TEXT').toUpperCase() !== 'TEXT') return null
    if (placeholders(header.text).length) return null
  }
  for (const b of buttons?.buttons ?? []) {
    const type = String(b?.type).toUpperCase()
    if (type === 'QUICK_REPLY' || type === 'PHONE_NUMBER') continue
    if (type === 'URL' && !placeholders(b.url).length) continue
    return null
  }

  const params = placeholders(body.text)
  return {
    name: String(raw.name),
    language: String(raw.language || 'en'),
    category: String(raw.category || ''),
    header: header?.text ? String(header.text) : '',
    body: String(body.text),
    footer: footer?.text ? String(footer.text) : '',
    params,
    named: String(raw.parameter_format || '').toUpperCase() === 'NAMED' || params.some(p => !/^\d+$/.test(p))
  }
}

/** The "components" part of a template send request. */
export function templateComponents(t: WaTemplate, values: Record<string, string>) {
  if (!t.params.length) return []
  return [
    {
      type: 'body',
      parameters: t.params.map(p =>
        t.named
          ? { type: 'text', parameter_name: p, text: values[p] ?? '' }
          : { type: 'text', text: values[p] ?? '' }
      )
    }
  ]
}
