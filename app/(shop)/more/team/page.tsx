'use client'

import * as React from 'react'
import Link from 'next/link'

import { count, DAY, fdt, initials, rs, startOfDay } from '@/lib/shop/format'
import { type Activity, loadActivity, teamStats, type TeamStats } from '@/lib/whatsapp/api'
import { ago, duration } from '@/lib/whatsapp/format'
import { friendly, useShop } from '@/components/shop/context'
import { Empty, Icon, Loading, OwnerOnly, TopBar } from '@/components/shop/ui'

type Period = 'today' | 'yesterday' | 'week' | 'month'

const PERIODS: [Period, string][] = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['week', '7 days'],
  ['month', '30 days']
]

function range(p: Period): [number, number] {
  const d0 = startOfDay(Date.now())
  switch (p) {
    case 'today':
      return [d0, d0 + DAY]
    case 'yesterday':
      return [d0 - DAY, d0]
    case 'week':
      return [d0 - 6 * DAY, d0 + DAY]
    case 'month':
      return [d0 - 29 * DAY, d0 + DAY]
  }
}

const KIND: Record<Activity['kind'], [string, string]> = {
  bill: ['bill', 'b'],
  stock: ['box', 'g'],
  product: ['layers', 'a'],
  customer: ['users', 'b'],
  udhaar: ['rupee', 'a'],
  job: ['wrench', 'g'],
  quote: ['doc', 'b'],
  chat: ['chat', 'g'],
  team: ['lock', 'b']
}

/** Things an owner usually wants to look at twice. */
const WATCH = /^(Cancelled|Deleted|Price of|WhatsApp NOT sent|Removed)/

export default function TeamPage() {
  const shop = useShop()
  const [period, setPeriod] = React.useState<Period>('today')
  const [actor, setActor] = React.useState('')
  const [stats, setStats] = React.useState<TeamStats | null>(null)
  const [feed, setFeed] = React.useState<Activity[] | null>(null)
  const [more, setMore] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const feedRef = React.useRef<HTMLDivElement>(null)
  const PAGE = 100

  React.useEffect(() => {
    if (!shop.isOwner) return
    const [from, to] = range(period)
    let live = true
    setStats(null)
    teamStats(from, to).then(
      s => live && setStats(s),
      e => live && setFailed(friendly(e))
    )
    return () => {
      live = false
    }
  }, [period, shop.isOwner])

  React.useEffect(() => {
    if (!shop.isOwner) return
    const [from, to] = range(period)
    let live = true
    setFeed(null)
    loadActivity({ from, to, actor: actor || undefined, limit: PAGE }).then(
      rows => {
        if (!live) return
        setFeed(rows)
        setMore(rows.length === PAGE)
      },
      e => live && setFailed(friendly(e))
    )
    return () => {
      live = false
    }
  }, [period, actor, shop.isOwner])

  if (!shop.isOwner) return <OwnerOnly title="Staff activity" />

  async function loadMore() {
    if (!feed?.length) return
    const [from, to] = range(period)
    const rows = await shop.run(() =>
      loadActivity({ from, to, actor: actor || undefined, before: feed[feed.length - 1].id, limit: PAGE })
    )
    if (!rows) return
    setFeed(f => [...(f ?? []), ...rows])
    setMore(rows.length === PAGE)
  }

  function show(email: string) {
    setActor(email)
    feedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const people = stats?.people ?? []
  const label = PERIODS.find(p => p[0] === period)?.[1].toLowerCase()

  return (
    <>
      <TopBar title="Staff activity" sub="Who did what, and how fast customers get answers" back="/more" />

      <div className="chips" role="tablist" aria-label="Period">
        {PERIODS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={period === k} className={'chip' + (period === k ? ' on' : '')} onClick={() => setPeriod(k)}>
            {l}
          </button>
        ))}
      </div>

      {failed ? <div className="note">{failed}</div> : null}

      {stats && stats.waiting ? (
        <Link className="card row" href="/chats?f=waiting" style={{ padding: '12px 14px' }}>
          <span className="ic r">
            <Icon name="chat" />
          </span>
          <span className="t">
            {count(stats.waiting, 'customer')} waiting for a reply now
            <small>
              {stats.oldest_waiting_at ? `Longest wait ${ago(stats.oldest_waiting_at).replace(' ago', '')}` : ''}
              {stats.unassigned_waiting ? ` · ${stats.unassigned_waiting} not assigned to anyone` : ''}
            </small>
          </span>
          <span className="chev">›</span>
        </Link>
      ) : null}

      <div className="sec">People</div>
      {stats === null ? (
        <Loading />
      ) : (
        people.map(p => (
          <div className="card person" key={p.email}>
            <div className="head">
              <span className="thumb">{initials(p.name || p.email)}</span>
              <span className="t">
                {p.name || p.email.split('@')[0]}
                {p.email === shop.me.email ? ' (you)' : ''}
                <small>
                  {p.role === 'owner' ? 'Owner' : 'Staff'} · opened the app {ago(p.last_seen_at)}
                </small>
              </span>
              <button className="btn sm" onClick={() => show(p.email)}>
                Activity
              </button>
            </div>
            <div className="kp">
              <div className="card">
                <div className="k">WhatsApp replies</div>
                <div className="v">{p.wa_sent}</div>
                {p.wa_failed ? <div className="k" style={{ color: 'var(--red)' }}>{p.wa_failed} not sent</div> : null}
              </div>
              <div className="card">
                <div className="k">Typical reply</div>
                <div className="v">{p.reply_secs === null ? '–' : duration(p.reply_secs * 1000)}</div>
                {p.replies ? <div className="k">{count(p.replies, 'answer')}</div> : null}
              </div>
              <div className="card">
                <div className="k">Waiting on them</div>
                <div className="v" style={p.waiting_chats ? { color: 'var(--red)' } : undefined}>{p.waiting_chats}</div>
                <div className="k">of {count(p.open_chats, 'open chat')}</div>
              </div>
              <div className="card">
                <div className="k">Bills</div>
                <div className="v">{p.bills}</div>
                <div className="k">{rs(p.sales)}</div>
              </div>
              <div className="card">
                <div className="k">Udhaar collected</div>
                <div className="v">{rs(p.collected)}</div>
              </div>
              <div className="card">
                <div className="k">All actions</div>
                <div className="v">{p.actions}</div>
                <div className="k">last {ago(p.last_action_at)}</div>
              </div>
            </div>
          </div>
        ))
      )}

      <div className="sec" ref={feedRef}>
        What happened {label}
      </div>
      <div className="chips">
        <button className={'chip' + (actor === '' ? ' on' : '')} onClick={() => setActor('')}>
          Everyone
        </button>
        {shop.team.map(t => (
          <button key={t.email} className={'chip' + (actor === t.email ? ' on' : '')} onClick={() => setActor(t.email)}>
            {t.email === shop.me.email ? 'Me' : t.name || t.email.split('@')[0]}
          </button>
        ))}
      </div>
      <div className="card feed">
        {feed === null ? (
          <Loading />
        ) : feed.length ? (
          feed.map(a => <FeedRow key={a.id} a={a} />)
        ) : (
          <Empty>Nothing recorded {label}.</Empty>
        )}
        {more ? (
          <button className="link center" onClick={loadMore}>
            Show older
          </button>
        ) : null}
      </div>

      <div className="note">
        Staff are told in Settings that their work in this app is recorded with their name. Customers&apos; own messages
        are not listed here; open Chats to read them.
      </div>
    </>
  )
}

function FeedRow({ a }: { a: Activity }) {
  const shop = useShop()
  const [icon, tone] = KIND[a.kind] ?? ['doc', 'b']
  const who = a.actor === 'system' ? 'System' : a.actor === shop.me.email ? 'You' : shop.memberName(a.actor)
  const body = (
    <>
      <span className={'ic ' + (WATCH.test(a.summary) ? 'r' : tone)}>
        <Icon name={icon} />
      </span>
      <span className="t">
        <b>{who}</b> · {a.summary}
        <small>{fdt(a.at)}</small>
      </span>
    </>
  )
  if (a.kind === 'chat' && a.ref) {
    return (
      <Link className="row" href={'/chats/' + a.ref}>
        {body}
      </Link>
    )
  }
  if (a.kind === 'bill' && a.ref) {
    return (
      <button className="row" onClick={() => shop.openSheet({ type: 'bill', id: a.ref })}>
        {body}
      </button>
    )
  }
  if ((a.kind === 'customer' || a.kind === 'udhaar') && shop.customer(a.ref)) {
    return (
      <button className="row" onClick={() => shop.openSheet({ type: 'customer', id: a.ref })}>
        {body}
      </button>
    )
  }
  return <div className="row">{body}</div>
}
