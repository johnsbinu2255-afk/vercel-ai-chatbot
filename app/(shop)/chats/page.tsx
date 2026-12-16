'use client'

import * as React from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'

import { initials } from '@/lib/shop/format'
import { loadChats, type WaChat, waStatus, type WaStatus, watchChats } from '@/lib/whatsapp/api'
import { chatName, duration, listTime, prettyPhone } from '@/lib/whatsapp/format'
import { friendly, useShop } from '@/components/shop/context'
import { Empty, Icon, Loading, TopBar } from '@/components/shop/ui'

type Filter = 'open' | 'waiting' | 'mine' | 'unassigned' | 'closed'

const FILTERS: [Filter, string][] = [
  ['open', 'Open'],
  ['waiting', 'Waiting'],
  ['mine', 'Mine'],
  ['unassigned', 'Unassigned'],
  ['closed', 'Closed']
]

export default function ChatsPage() {
  const shop = useShop()
  const params = useSearchParams()
  const [filter, setFilter] = React.useState<Filter>(() => {
    const f = params?.get('f')
    return FILTERS.some(([k]) => k === f) ? (f as Filter) : 'open'
  })
  const [q, setQ] = React.useState('')
  const [chats, setChats] = React.useState<WaChat[] | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const [status, setStatus] = React.useState<WaStatus | null>(null)
  const [now, setNow] = React.useState(() => Date.now())

  const load = React.useCallback(() => {
    loadChats().then(
      c => {
        setChats(c)
        setFailed(null)
        setNow(Date.now())
      },
      e => setFailed(friendly(e))
    )
  }, [])

  React.useEffect(() => {
    load()
    waStatus().then(setStatus, () => {})
  }, [load])

  React.useEffect(() => {
    const stop = watchChats(load)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, 20000)
    return () => {
      stop()
      clearInterval(timer)
    }
  }, [load])

  const me = shop.me.email
  const all = chats ?? []
  const test: Record<Filter, (c: WaChat) => boolean> = {
    open: c => c.status === 'open',
    waiting: c => c.status === 'open' && c.last_direction === 'in',
    mine: c => c.status === 'open' && c.assigned_to === me,
    unassigned: c => c.status === 'open' && !c.assigned_to,
    closed: c => c.status === 'closed'
  }
  const term = q.trim().toLowerCase()
  let list = all.filter(test[filter])
  if (term) {
    list = list.filter(c =>
      `${chatName(c, shop.customer(c.customer_id))} ${c.profile_name} ${c.wa_id} ${c.last_preview}`.toLowerCase().includes(term)
    )
  }
  // Longest wait first, so nobody is forgotten.
  if (filter === 'waiting') {
    list = [...list].sort((a, b) => String(a.last_message_at).localeCompare(String(b.last_message_at)))
  }
  const waiting = all.filter(test.waiting).length

  return (
    <>
      <TopBar
        title="Chats"
        sub={waiting ? `${waiting} waiting for a reply` : 'WhatsApp Business'}
      />

      {status && !status.ready ? (
        <div className="note">
          WhatsApp is not connected yet, so messages can&apos;t be sent from here.{' '}
          {shop.isOwner ? <Link href="/more/settings#whatsapp">Set it up in Settings</Link> : 'Ask the owner to set it up.'}
        </div>
      ) : null}

      <button className="btn blue" onClick={() => shop.openSheet({ type: 'newChat' })}>
        <Icon name="plus" />
        New chat
      </button>

      <div className="search">
        <Icon name="search" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Name, number or message" aria-label="Search chats" />
      </div>

      <div className="chips" role="tablist" aria-label="Show">
        {FILTERS.map(([k, label]) => {
          const n = all.filter(test[k]).length
          return (
            <button key={k} role="tab" aria-selected={filter === k} className={'chip' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>
              {label}
              {k !== 'closed' && n ? ` · ${n}` : ''}
            </button>
          )
        })}
      </div>

      <div className="card">
        {failed ? (
          <Empty>{failed}</Empty>
        ) : chats === null ? (
          <Loading />
        ) : list.length ? (
          list.map(c => {
            const name = chatName(c, shop.customer(c.customer_id))
            const isWaiting = c.status === 'open' && c.last_direction === 'in'
            const waitMs = isWaiting && c.last_message_at ? now - new Date(c.last_message_at).getTime() : 0
            return (
              <Link className="row" key={c.id} href={'/chats/' + c.id}>
                <span className="thumb wa">{initials(name)}</span>
                <span className="t">
                  {name}
                  <small>
                    {c.last_direction === 'out' ? '↪ ' : ''}
                    {c.last_preview || (c.customer_id ? prettyPhone(c.wa_id) : 'No messages yet')}
                  </small>
                  <span className="tags">
                    {c.assigned_to ? (
                      <span className={'pill ' + (c.assigned_to === me ? 'b' : 'n')}>
                        {c.assigned_to === me ? 'You' : shop.memberName(c.assigned_to)}
                      </span>
                    ) : c.status === 'open' ? (
                      <span className="pill n">Unassigned</span>
                    ) : null}
                    {isWaiting ? (
                      <span className={'pill ' + (waitMs > 30 * 60000 ? 'r' : 'a')}>Waiting {duration(waitMs)}</span>
                    ) : null}
                  </span>
                </span>
                <span className={'r chat' + (c.unread ? ' new' : '')}>
                  {listTime(c.last_message_at)}
                  {c.unread ? <span className="unread">{c.unread}</span> : null}
                </span>
              </Link>
            )
          })
        ) : (
          <Empty>
            {all.length
              ? 'No chats here.'
              : 'No WhatsApp chats yet. When customers message your business number, they appear here.'}
          </Empty>
        )}
      </div>
    </>
  )
}
