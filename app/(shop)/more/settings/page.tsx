'use client'

import * as React from 'react'
import { toast } from 'react-hot-toast'

import { addCategory, addStaff, allBills, loadMembers, removeStaff, saveSettings } from '@/lib/shop/api'
import { billNo, csv, fdt } from '@/lib/shop/format'
import type { Member, StaffArea } from '@/lib/shop/types'
import {
  addQuickReply,
  deleteQuickReply,
  loadQuickReplies,
  type QuickReply,
  waStatus,
  type WaStatus
} from '@/lib/whatsapp/api'
import { useShop } from '@/components/shop/context'
import { Empty, Icon, Loading, TopBar } from '@/components/shop/ui'

const ACCESS: [StaffArea, string, string, string][] = [
  ['summary', 'Night summary', "Today's sales and profit", 'chat'],
  ['reports', 'Reports', 'Sales and profit, day to year', 'chart'],
  ['suppliers', 'Suppliers', 'Purchases, payments, what you owe', 'truck'],
  ['expenses', 'Expenses', "Add expenses, today's closing", 'wallet'],
  ['costs', 'Buying prices', 'Buying prices, profit per item', 'rupee'],
  ['cancel', 'Cancel bills', 'Cancel wrong bills; stock goes back', 'bill']
]

function download(name: string, text: string) {
  // The BOM makes Excel read ₹ and other characters correctly.
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function SettingsPage() {
  const shop = useShop()
  const s = shop.settings
  const [form, setForm] = React.useState({
    name: s.name,
    address: s.address,
    phone: s.phone,
    owner_whatsapp: s.owner_whatsapp,
    summary_time: s.summary_time
  })
  const [members, setMembers] = React.useState<Member[] | null>(null)
  const [email, setEmail] = React.useState('')
  const [staffName, setStaffName] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [removing, setRemoving] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const access = s.staff_access ?? []

  async function toggle(area: StaffArea, label: string, on: boolean) {
    setSaving(true)
    const next = on ? access.filter(a => a !== area) : [...access, area]
    const ok = await shop.run(
      () => saveSettings({ staff_access: next }),
      on ? label + ' locked for staff' : 'Staff can now use ' + label
    )
    if (ok !== undefined) await shop.refresh()
    setSaving(false)
  }

  const loadTeam = React.useCallback(() => {
    loadMembers().then(setMembers, () => setMembers([]))
  }, [])
  React.useEffect(() => {
    if (shop.isOwner) loadTeam()
  }, [shop.isOwner, loadTeam])

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }))

  async function saveShop(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) return toast.error('Type the shop name')
    const ok = await shop.run(
      () =>
        saveSettings({
          name: form.name.trim(),
          address: form.address.trim(),
          phone: form.phone.trim(),
          owner_whatsapp: form.owner_whatsapp.trim(),
          summary_time: form.summary_time || '21:00'
        }),
      'Saved'
    )
    if (ok !== undefined) await shop.refresh()
  }

  async function invite(e: React.FormEvent) {
    e.preventDefault()
    const clean = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return toast.error('Type a full email address')
    const ok = await shop.run(() => addStaff(clean, staffName), 'Staff added')
    if (ok !== undefined) {
      setEmail('')
      setStaffName('')
      loadTeam()
    }
  }

  async function exportBills() {
    setBusy(true)
    const bills = await shop.run(() => allBills())
    setBusy(false)
    if (!bills) return
    const rows: (string | number)[][] = [['Bill', 'Date', 'Customer', 'Phone', 'Items', 'Total', 'Cash', 'UPI', 'Card', 'Udhaar', 'Cancelled']]
    for (const b of bills) {
      const c = shop.customer(b.customer_id)
      rows.push([
        billNo(b.no),
        fdt(b.created_at),
        c?.name ?? 'Walk-in',
        c?.phone ?? '',
        b.items.map(l => `${l.name} x${l.qty} @ ${l.price}`).join('; '),
        b.total,
        b.paid_cash,
        b.paid_upi,
        b.paid_card,
        b.due,
        b.cancelled ? 'Yes' : ''
      ])
    }
    download(`bills-${new Date().toISOString().slice(0, 10)}.csv`, csv(rows))
  }

  function exportStock() {
    const rows: (string | number)[][] = [['Product', 'Category', 'Brand', 'Code', 'Buy price', 'Sell price', 'In stock', 'Alert at', 'Warranty months', 'Fits']]
    for (const p of shop.products) {
      rows.push([
        p.name,
        shop.category(p.category_id)?.name ?? '',
        p.brand,
        p.code,
        shop.costs[p.id] ?? '',
        p.price,
        p.qty,
        p.reorder_level,
        p.warranty_months,
        p.fits
      ])
    }
    download(`stock-${new Date().toISOString().slice(0, 10)}.csv`, csv(rows))
  }

  return (
    <>
      <TopBar title="Settings" back="/more" />

      <div className="sec">Shop details</div>
      {shop.isOwner ? (
        <form className="card fg" onSubmit={saveShop}>
          <label className="f full">
            Shop name
            <input className="in" value={form.name} onChange={set('name')} />
          </label>
          <label className="f">
            Phone
            <input className="in" inputMode="tel" value={form.phone} onChange={set('phone')} />
          </label>
          <label className="f">
            Address
            <input className="in" value={form.address} onChange={set('address')} />
          </label>
          <label className="f">
            Night summary to (WhatsApp)
            <input className="in" inputMode="tel" value={form.owner_whatsapp} onChange={set('owner_whatsapp')} placeholder="Your number" />
          </label>
          <label className="f">
            Summary ready at
            <input className="in" type="time" value={form.summary_time} onChange={set('summary_time')} />
          </label>
          <div className="full">
            <button className="btn blue" type="submit">
              Save
            </button>
          </div>
        </form>
      ) : (
        <div className="card">
          <div className="row">
            <span className="t">
              {s.name}
              <small>{[s.address, s.phone].filter(Boolean).join(' · ') || 'Only the owner can change these'}</small>
            </span>
          </div>
        </div>
      )}

      {shop.isOwner ? (
        <>
          <div className="sec">Staff</div>
          <div className="card stack">
            <span className="muted" style={{ fontSize: 14 }}>
              Add a staff member&apos;s Gmail here. Then send them the website link: they tap <b>Create an account</b> with
              that same Gmail and choose a password. Staff can sell, add stock and see customers. Use{' '}
              <b>Staff access</b> below to unlock more.
            </span>
            {members === null ? (
              <Loading />
            ) : (
              <div>
                {members.map(m => (
                  <div className="row" key={m.email}>
                    <span className={'ic ' + (m.role === 'owner' ? 'b' : 'a')}>
                      <Icon name={m.role === 'owner' ? 'lock' : 'users'} />
                    </span>
                    <span className="t">
                      {m.name || m.email}
                      <small>
                        {m.name ? m.email + ' · ' : ''}
                        {m.role === 'owner' ? 'Owner' : 'Staff'}
                      </small>
                    </span>
                    {m.role === 'staff' ? (
                      removing === m.email ? (
                        <span className="btns">
                          <button
                            className="btn sm red"
                            onClick={async () => {
                              const ok = await shop.run(() => removeStaff(m.email), 'Staff removed')
                              setRemoving(null)
                              if (ok !== undefined) loadTeam()
                            }}
                          >
                            Remove
                          </button>
                          <button className="btn sm" onClick={() => setRemoving(null)}>
                            Keep
                          </button>
                        </span>
                      ) : (
                        <button className="btn sm" onClick={() => setRemoving(m.email)}>
                          Remove
                        </button>
                      )
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            <form className="fg" onSubmit={invite}>
              <label className="f">
                Staff Gmail
                <input className="in" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@gmail.com" />
              </label>
              <label className="f">
                Name
                <input className="in" value={staffName} onChange={e => setStaffName(e.target.value)} placeholder="optional" />
              </label>
              <div className="full">
                <button className="btn blue" type="submit">
                  <Icon name="plus" />
                  Add staff
                </button>
              </div>
            </form>
          </div>

          <div className="sec">Staff access</div>
          <div className="card">
            <span className="muted" style={{ fontSize: 14, display: 'block', paddingBottom: 4 }}>
              Turn a section on to let all staff use it. Turn it off and it locks again straight away.
            </span>
            {ACCESS.map(([area, label, note, icon]) => {
              const on = access.includes(area)
              return (
                <div className="row" key={area}>
                  <span className={'ic ' + (on ? 'g' : 'a')}>
                    <Icon name={on ? icon : 'lock'} />
                  </span>
                  <span className="t">
                    {label}
                    <small>{note}</small>
                  </span>
                  <button
                    className="switch"
                    role="switch"
                    aria-checked={on}
                    aria-label={'Staff can use ' + label}
                    disabled={saving}
                    onClick={() => toggle(area, label, on)}
                  />
                </div>
              )
            })}
          </div>

          <WhatsAppSettings />

          <div className="sec">Categories</div>
          <div className="card stack">
            <div className="chips wrap">
              {shop.categories.map(c => (
                <span className="chip" key={c.id}>
                  {c.name}
                </span>
              ))}
            </div>
            <form
              className="btns"
              onSubmit={async e => {
                e.preventDefault()
                if (!category.trim()) return
                const ok = await shop.run(
                  () => addCategory(category, shop.categories.length + 1),
                  'Category added'
                )
                if (ok !== undefined) {
                  setCategory('')
                  await shop.refresh()
                }
              }}
            >
              <input
                className="in"
                style={{ flex: 1, minWidth: 0 }}
                value={category}
                onChange={e => setCategory(e.target.value)}
                placeholder="New category, e.g. Seat Covers"
                aria-label="New category"
              />
              <button className="btn" type="submit">
                Add
              </button>
            </form>
          </div>

          <div className="sec">Backup</div>
          <div className="card stack">
            <span className="muted" style={{ fontSize: 14 }}>
              Download your data as Excel files (CSV). Do this every week and keep the files safe.
            </span>
            <div className="btns">
              <button className="btn" onClick={exportBills} disabled={busy}>
                <Icon name="download" />
                All bills
              </button>
              <button className="btn" onClick={exportStock}>
                <Icon name="download" />
                Stock list
              </button>
            </div>
          </div>
        </>
      ) : null}

      <div className="sec">Account</div>
      <div className="card">
        <button className="row" onClick={() => shop.openSheet({ type: 'account' })}>
          <span className="t">
            {shop.me.email}
            <small>{shop.isOwner ? 'Owner' : 'Staff'} · tap to sign out</small>
          </span>
          <span className="chev">›</span>
        </button>
      </div>
      <div className="note">
        {shop.isOwner
          ? 'Staff see this note: their work in the app is recorded with their name.'
          : 'Your work in this app (bills, stock and price changes, customers, udhaar and WhatsApp replies) is recorded with your name, and the owner can see it.'}
      </div>
      {!shop.isOwner ? <Empty>Ask the owner if you need something changed here.</Empty> : null}
    </>
  )
}

const SETTINGS: [string, string, string][] = [
  ['accessToken', 'WHATSAPP_ACCESS_TOKEN', 'Permanent token of a System User in Meta Business Settings'],
  ['phoneNumberId', 'WHATSAPP_PHONE_NUMBER_ID', 'WhatsApp → API Setup in your Meta app'],
  ['businessAccountId', 'WHATSAPP_BUSINESS_ACCOUNT_ID', 'Same page; needed for templates'],
  ['appSecret', 'WHATSAPP_APP_SECRET', 'App settings → Basic; proves webhook calls come from Meta'],
  ['verifyToken', 'WHATSAPP_VERIFY_TOKEN', 'Any password you choose; type the same one in Meta'],
  ['serviceRoleKey', 'SUPABASE_SERVICE_ROLE_KEY', 'Supabase → Project Settings → API; lets the server save messages']
]

/** Owner: is WhatsApp connected, where Meta should send messages, and quick replies. */
function WhatsAppSettings() {
  const shop = useShop()
  const [status, setStatus] = React.useState<WaStatus | null>(null)
  const [failed, setFailed] = React.useState('')
  const [replies, setReplies] = React.useState<QuickReply[] | null>(null)
  const [title, setTitle] = React.useState('')
  const [body, setBody] = React.useState('')
  const [origin, setOrigin] = React.useState('')

  const loadReplies = React.useCallback(() => {
    loadQuickReplies().then(setReplies, () => setReplies([]))
  }, [])

  React.useEffect(() => {
    setOrigin(window.location.origin)
    waStatus(true).then(setStatus, e => setFailed(e instanceof Error ? e.message : String(e)))
    loadReplies()
  }, [loadReplies])

  const webhook = origin + '/api/whatsapp/webhook'

  return (
    <>
      <div className="sec" id="whatsapp">
        WhatsApp Business
      </div>
      <div className="card stack">
        {status === null && !failed ? (
          <Loading />
        ) : status?.phone?.display_phone_number ? (
          <div className="row">
            <span className="ic g">
              <Icon name="check" />
            </span>
            <span className="t">
              Connected: {status.phone.display_phone_number}
              <small>
                {status.phone.verified_name}
                {status.phone.quality_rating ? ` · quality ${status.phone.quality_rating.toLowerCase()}` : ''}
              </small>
            </span>
          </div>
        ) : (
          <div className="row">
            <span className="ic a">
              <Icon name="alert" />
            </span>
            <span className="t">
              Not connected yet
              <small className="wrap">{status?.error || failed || 'Fill in the settings below on your server (Vercel → Environment Variables), then redeploy.'}</small>
            </span>
          </div>
        )}
        {status ? (
          <div>
            {SETTINGS.map(([k, env, help]) => (
              <div className="row" key={k}>
                <span className={'pill ' + (status.configured[k] ? 'g' : 'r')}>{status.configured[k] ? 'Set' : 'Missing'}</span>
                <span className="t">
                  {env}
                  <small className="wrap">{help}</small>
                </span>
              </div>
            ))}
          </div>
        ) : null}
        <label className="f">
          Webhook address (paste in Meta → WhatsApp → Configuration)
          <span className="btns">
            <input className="in" style={{ flex: 1, minWidth: 0 }} readOnly value={webhook} onFocus={e => e.target.select()} />
            <button
              className="btn"
              type="button"
              onClick={() => navigator.clipboard?.writeText(webhook).then(() => toast.success('Copied'), () => {})}
            >
              Copy
            </button>
          </span>
        </label>
        <span className="muted" style={{ fontSize: 13 }}>
          In Meta, subscribe the webhook to the <b>messages</b> field. Step-by-step setup is in the README.
        </span>
      </div>

      <div className="sec">Quick replies</div>
      <div className="card stack">
        <span className="muted" style={{ fontSize: 14 }}>
          Ready-made answers staff can drop into a WhatsApp reply.
        </span>
        {replies === null ? (
          <Loading />
        ) : (
          <div>
            {replies.map(r => (
              <div className="row" key={r.id}>
                <span className="t">
                  {r.title}
                  <small className="wrap">{r.body}</small>
                </span>
                <button
                  className="btn sm"
                  onClick={async () => {
                    const ok = await shop.run(() => deleteQuickReply(r.id), 'Removed')
                    if (ok !== undefined) loadReplies()
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
        <form
          className="fg"
          onSubmit={async e => {
            e.preventDefault()
            if (!title.trim() || !body.trim()) return toast.error('Type a title and the message')
            const ok = await shop.run(() => addQuickReply(title, body), 'Quick reply added')
            if (ok !== undefined) {
              setTitle('')
              setBody('')
              loadReplies()
            }
          }}
        >
          <label className="f full">
            Title
            <input className="in" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Fitting time" />
          </label>
          <label className="f full">
            Message
            <textarea className="in" rows={3} value={body} onChange={e => setBody(e.target.value)} placeholder="Fitting takes about 2 hours." />
          </label>
          <div className="full">
            <button className="btn blue" type="submit">
              <Icon name="plus" />
              Add quick reply
            </button>
          </div>
        </form>
      </div>
    </>
  )
}
