'use client'

import * as React from 'react'
import Link from 'next/link'

import { countStock } from '@/lib/shop/api'
import { count, fd, num, rs } from '@/lib/shop/format'
import type { Product } from '@/lib/shop/types'
import { useShop } from '@/components/shop/context'
import { Empty, Icon, Sheet, TopBar } from '@/components/shop/ui'

// Counting the whole shop takes a while: keep the numbers on this phone until they are saved.
const DRAFT = 'shop-stock-count'

type Counts = Record<string, number>
interface Result {
  changed: number
  less: number
  more: number
  lessValue: number
  moreValue: number
}

export default function StockCountPage() {
  const shop = useShop()
  const [counts, setCounts] = React.useState<Counts>({})
  const [started, setStarted] = React.useState(() => Date.now())
  const [ready, setReady] = React.useState(false)
  const [q, setQ] = React.useState('')
  const [filter, setFilter] = React.useState('')
  const [reviewing, setReviewing] = React.useState(false)
  const [clearing, setClearing] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState<Result | null>(null)

  React.useEffect(() => {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) || 'null')
      if (d && d.counts) {
        setCounts(d.counts)
        setStarted(d.started || Date.now())
      }
    } catch {}
    setReady(true)
  }, [])
  React.useEffect(() => {
    if (!ready) return
    try {
      if (Object.keys(counts).length) localStorage.setItem(DRAFT, JSON.stringify({ started, counts }))
      else localStorage.removeItem(DRAFT)
    } catch {}
  }, [counts, started, ready])

  // Only products that are still in the app count; a product deleted meanwhile is dropped.
  // Grouped by category (shelf by shelf), then A to Z.
  const order = new Map(shop.categories.map((c, i) => [c.id, i]))
  const live = [...shop.products].sort(
    (a, b) =>
      (order.get(a.category_id ?? -1) ?? 999) - (order.get(b.category_id ?? -1) ?? 999) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  )
  const counted = live.filter(p => counts[p.id] !== undefined)
  const changes = counted.filter(p => counts[p.id] !== p.qty)
  const term = q.trim().toLowerCase()
  const list = live.filter(p => {
    if (filter === 'left' && counts[p.id] !== undefined) return false
    if (filter === 'diff' && (counts[p.id] === undefined || counts[p.id] === p.qty)) return false
    if (filter && filter !== 'left' && filter !== 'diff' && String(p.category_id) !== filter) return false
    return !term || `${p.name} ${p.brand} ${p.code}`.toLowerCase().includes(term)
  })

  function set(p: Product, value: number | undefined) {
    setCounts(c => {
      const next = { ...c }
      if (value === undefined) delete next[p.id]
      else next[p.id] = Math.max(0, Math.round(value))
      return next
    })
  }
  const step = (p: Product, by: number) => set(p, (counts[p.id] ?? p.qty) + by)

  const summary = (rows: Product[]): Result => {
    const r = { changed: rows.length, less: 0, more: 0, lessValue: 0, moreValue: 0 }
    for (const p of rows) {
      const d = counts[p.id] - p.qty
      if (d < 0) {
        r.less -= d
        r.lessValue -= d * p.price
      } else {
        r.more += d
        r.moreValue += d * p.price
      }
    }
    return r
  }

  async function save() {
    const rows = changes.map(p => ({ product_id: p.id, qty: counts[p.id] }))
    const before = summary(changes)
    setBusy(true)
    const ok = await shop.run(() => countStock(rows, 'Stock count ' + fd(Date.now())))
    setBusy(false)
    if (ok === undefined) return
    setReviewing(false)
    setCounts({})
    setStarted(Date.now())
    setResult(before)
    await shop.refresh()
  }

  if (result) {
    return (
      <>
        <TopBar title="Stock count" back="/stock" />
        <div className="done">
          <span className="tick">
            <Icon name="check" />
          </span>
          <h1>Stock count saved</h1>
          <p>{count(result.changed, 'product')} updated. Products you didn’t change stay as they were.</p>
        </div>
        <div className="card">
          <div className="row">
            <span className="t">
              Missing
              <small>fewer on the shelf than in the app</small>
            </span>
            <span className="r" style={{ color: result.less ? 'var(--red)' : undefined }}>
              {count(result.less, 'piece')}
              <small>{rs(result.lessValue)} at selling price</small>
            </span>
          </div>
          <div className="row">
            <span className="t">
              Extra
              <small>more on the shelf than in the app</small>
            </span>
            <span className="r">
              {count(result.more, 'piece')}
              <small>{rs(result.moreValue)} at selling price</small>
            </span>
          </div>
        </div>
        <Link className="big blue" href="/stock">
          Back to stock
        </Link>
        <button className="link center" onClick={() => setResult(null)}>
          Start another count
        </button>
      </>
    )
  }

  const pct = live.length ? Math.round((counted.length / live.length) * 100) : 0
  const diff = summary(changes)

  return (
    <>
      <TopBar title="Stock count" sub="Count what is on the shelf" back="/stock" />
      <div className="card count-head">
        <div className="count-nums">
          <span>
            <b>{counted.length}</b> of {live.length} counted
          </span>
          <span>
            <b>{changes.length}</b> different
          </span>
        </div>
        <div className="bar" aria-hidden="true">
          <i style={{ width: pct + '%' }} />
        </div>
        <small className="muted">
          Type the number on the shelf, or tap ✓ if the app is right. Products you skip stay as they are.
          {counted.length ? ' Your count is kept on this phone until you save it, started ' + fd(started) + '.' : ''}
        </small>
      </div>
      <div className="search">
        <Icon name="search" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search product" aria-label="Search product" />
      </div>
      <div className="chips">
        <button className={'chip' + (!filter ? ' on' : '')} onClick={() => setFilter('')}>
          All
        </button>
        <button className={'chip' + (filter === 'left' ? ' on' : '')} onClick={() => setFilter('left')}>
          Not counted ({live.length - counted.length})
        </button>
        <button className={'chip' + (filter === 'diff' ? ' on' : '')} onClick={() => setFilter('diff')}>
          Different ({changes.length})
        </button>
        {shop.categories.map(c => {
          const inCat = live.filter(p => p.category_id === c.id)
          if (!inCat.length) return null
          const done = inCat.filter(p => counts[p.id] !== undefined).length
          return (
            <button
              key={c.id}
              className={'chip' + (filter === String(c.id) ? ' on' : '')}
              onClick={() => setFilter(String(c.id))}
            >
              {c.name} {done}/{inCat.length}
            </button>
          )
        })}
      </div>

      <div className="card">
        {list.length ? (
          list.map(p => {
            const n = counts[p.id]
            const d = n === undefined ? null : n - p.qty
            return (
              <div className={'crow' + (d === null ? '' : d === 0 ? ' same' : ' diff')} key={p.id}>
                <span className="t">
                  {p.name}
                  <small>
                    {shop.category(p.category_id)?.name ?? 'No category'} · In app: <b>{p.qty}</b>
                  </small>
                </span>
                <span className="cnt">
                  <button onClick={() => step(p, -1)} aria-label={'One less ' + p.name}>
                    −
                  </button>
                  <input
                    inputMode="numeric"
                    value={n === undefined ? '' : String(n)}
                    placeholder={String(p.qty)}
                    onChange={e => set(p, e.target.value.trim() === '' ? undefined : num(e.target.value))}
                    aria-label={'Counted ' + p.name}
                  />
                  <button onClick={() => step(p, 1)} aria-label={'One more ' + p.name}>
                    +
                  </button>
                </span>
                {d === null ? (
                  <button className="same-btn" onClick={() => set(p, p.qty)} aria-label={'Same as app: ' + p.name}>
                    <Icon name="check" />
                  </button>
                ) : (
                  <span className={'pill ' + (d === 0 ? 'g' : d < 0 ? 'r' : 'b')}>{d === 0 ? 'OK' : (d > 0 ? '+' : '') + d}</span>
                )}
              </div>
            )
          })
        ) : (
          <Empty>{filter === 'diff' ? 'No differences yet.' : 'Nothing here.'}</Empty>
        )}
      </div>

      {counted.length ? (
        <div className="savebar">
          <button className="btn" onClick={() => setClearing(true)}>
            Clear
          </button>
          <button className="big" onClick={() => setReviewing(true)} disabled={!changes.length}>
            {changes.length ? `Review ${count(changes.length, 'change')}` : 'No changes yet'}
          </button>
        </div>
      ) : null}

      {reviewing ? (
        <Sheet title="Save stock count" onClose={() => setReviewing(false)}>
          <div className="card">
            {changes.map(p => {
              const d = counts[p.id] - p.qty
              return (
                <div className="row" key={p.id}>
                  <span className="t">
                    {p.name}
                    <small>
                      In app {p.qty} → counted {counts[p.id]}
                    </small>
                  </span>
                  <span className={'pill ' + (d < 0 ? 'r' : 'b')}>{(d > 0 ? '+' : '') + d}</span>
                </div>
              )
            })}
          </div>
          <div className="card">
            <div className="row">
              <span className="t">Missing</span>
              <span className="r">
                {count(diff.less, 'piece')}
                <small>{rs(diff.lessValue)}</small>
              </span>
            </div>
            <div className="row">
              <span className="t">Extra</span>
              <span className="r">
                {count(diff.more, 'piece')}
                <small>{rs(diff.moreValue)}</small>
              </span>
            </div>
          </div>
          <button className="big" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : `Save ${count(changes.length, 'change')}`}
          </button>
        </Sheet>
      ) : null}

      {clearing ? (
        <Sheet title="Clear this count?" onClose={() => setClearing(false)}>
          <p className="muted" style={{ margin: 0 }}>
            The {count(counted.length, 'number')} you typed will be removed. Nothing in the app changes.
          </p>
          <div className="btns">
            <button
              className="btn red"
              onClick={() => {
                setCounts({})
                setStarted(Date.now())
                setClearing(false)
              }}
            >
              Clear count
            </button>
            <button className="btn" onClick={() => setClearing(false)}>
              Keep counting
            </button>
          </div>
        </Sheet>
      ) : null}
    </>
  )
}
