'use client'

import * as React from 'react'
import Textarea from 'react-textarea-autosize'

import { addCustomer } from '@/lib/shop/api'
import {
  addNote,
  assignChat,
  loadChat,
  loadMessages,
  loadQuickReplies,
  loadTemplates,
  markRead,
  type QuickReply,
  sendTemplate,
  sendText,
  setChatStatus,
  type WaChat,
  type WaMessage,
  watchChats
} from '@/lib/whatsapp/api'
import { chatName, clock, dayLabel, duration, prettyPhone, windowLeft } from '@/lib/whatsapp/format'
import { templateText, type WaTemplate } from '@/lib/whatsapp/templates'
import { friendly, useShop } from '@/components/shop/context'
import { Empty, Icon, Loading, TopBar } from '@/components/shop/ui'

type Mode = 'reply' | 'note' | 'template'

export default function ChatPage({ params }: { params: { id: string } }) {
  const id = params.id
  const shop = useShop()
  const [chat, setChat] = React.useState<WaChat | null | undefined>(undefined)
  const [messages, setMessages] = React.useState<WaMessage[]>([])
  const [failed, setFailed] = React.useState<string | null>(null)
  const [mode, setMode] = React.useState<Mode>('reply')
  const [text, setText] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [quick, setQuick] = React.useState<QuickReply[] | null>(null)
  const [showQuick, setShowQuick] = React.useState(false)
  const [now, setNow] = React.useState(() => Date.now())
  const lastCount = React.useRef(0)
  const { refreshChats } = shop

  const load = React.useCallback(async () => {
    try {
      const [c, m] = await Promise.all([loadChat(id), loadMessages(id)])
      setChat(c)
      setMessages(m)
      setFailed(null)
      setNow(Date.now())
      if (c && c.unread > 0) {
        await markRead(id)
        refreshChats()
      }
    } catch (e) {
      setFailed(friendly(e))
    }
  }, [id, refreshChats])

  React.useEffect(() => {
    load()
    const stop = watchChats(load, id)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, 10000)
    return () => {
      stop()
      clearInterval(timer)
    }
  }, [id, load])

  // Jump to the newest message when one arrives.
  React.useEffect(() => {
    if (messages.length !== lastCount.current) {
      // To the very bottom, so the newest message sits above the reply box, not under it.
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: lastCount.current ? 'smooth' : 'auto' })
      lastCount.current = messages.length
    }
  }, [messages.length])

  if (chat === undefined) {
    return (
      <>
        <TopBar title="Chat" back="/chats" />
        {failed ? <Empty>{failed}</Empty> : <Loading />}
      </>
    )
  }
  if (chat === null) {
    return (
      <>
        <TopBar title="Chat" back="/chats" />
        <Empty>This chat doesn&apos;t exist.</Empty>
      </>
    )
  }

  const customer = shop.customer(chat.customer_id)
  const name = chatName(chat, customer)
  const left = windowLeft(chat, now)
  const canReply = left > 0
  const activeMode: Mode = mode === 'reply' && !canReply ? 'template' : mode

  async function submit() {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    const ok = await shop.run(
      () => (activeMode === 'note' ? addNote(id, body) : sendText(id, body)),
      activeMode === 'note' ? 'Note saved' : undefined
    )
    setBusy(false)
    if (ok !== undefined) {
      setText('')
      setShowQuick(false)
      await load()
      refreshChats()
    }
  }

  async function openQuick() {
    setShowQuick(s => !s)
    if (!quick) loadQuickReplies().then(setQuick, () => setQuick([]))
  }

  return (
    <>
      <TopBar
        title={name}
        sub={prettyPhone(chat.wa_id) + (customer ? '' : chat.profile_name ? ' · not saved as customer' : '')}
        back="/chats"
      />

      <ChatControls chat={chat} name={name} onChange={load} />

      <div className={'win ' + (canReply ? 'ok' : 'no')}>
        <Icon name={canReply ? 'check' : 'lock'} />
        {canReply
          ? `You can reply freely for ${duration(left)}.`
          : chat.last_inbound_at
          ? 'More than 24 hours since the customer wrote. Only an approved template can be sent until they reply.'
          : 'The customer hasn’t written yet. Start with an approved template.'}
      </div>

      <div className="thread">
        {messages.length ? (
          messages.map((m, i) => {
            const prev = messages[i - 1]
            const newDay = !prev || new Date(prev.sent_at).toDateString() !== new Date(m.sent_at).toDateString()
            return (
              <React.Fragment key={m.id}>
                {newDay ? <span className="day">{dayLabel(m.sent_at)}</span> : null}
                <Bubble m={m} />
              </React.Fragment>
            )
          })
        ) : (
          <Empty>No messages yet.</Empty>
        )}
      </div>

      <div className={'composer' + (activeMode === 'note' ? ' noting' : '') + (activeMode === 'template' ? ' tall' : '')}>
        <div className="chips">
          <button className={'chip' + (activeMode === 'reply' ? ' on' : '')} disabled={!canReply} onClick={() => setMode('reply')}>
            Reply
          </button>
          <button className={'chip' + (activeMode === 'note' ? ' note-on' : '')} onClick={() => setMode('note')}>
            Note
          </button>
          <button className={'chip' + (activeMode === 'template' ? ' on' : '')} onClick={() => setMode('template')}>
            Template
          </button>
          {activeMode === 'reply' ? (
            <button className={'chip' + (showQuick ? ' on' : '')} onClick={openQuick}>
              Quick replies
            </button>
          ) : null}
        </div>

        {activeMode === 'reply' && showQuick ? (
          <div className="card">
            {quick === null ? (
              <Loading />
            ) : quick.length ? (
              quick.map(r => (
                <button
                  className="row"
                  key={r.id}
                  onClick={() => {
                    setText(t => (t ? t + '\n' : '') + r.body)
                    setShowQuick(false)
                  }}
                >
                  <span className="t">
                    {r.title}
                    <small>{r.body}</small>
                  </span>
                </button>
              ))
            ) : (
              <Empty>No quick replies yet. The owner can add them in Settings.</Empty>
            )}
          </div>
        ) : null}

        {activeMode === 'template' ? (
          <TemplatePanel chatId={id} name={customer?.name || chat.profile_name} onSent={load} />
        ) : (
          <div className="bar">
            <Textarea
              minRows={1}
              maxRows={6}
              value={text}
              onChange={e => setText(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  submit()
                }
              }}
              placeholder={activeMode === 'note' ? 'Note for the team (the customer won’t see it)' : 'Type a reply'}
              aria-label={activeMode === 'note' ? 'Note' : 'Reply'}
            />
            <button className="send" onClick={submit} disabled={busy || !text.trim()} aria-label={activeMode === 'note' ? 'Save note' : 'Send'}>
              <Icon name={activeMode === 'note' ? 'check' : 'send'} />
            </button>
          </div>
        )}
      </div>
    </>
  )
}

/** Who handles the chat, open/closed, and the linked customer. */
function ChatControls({ chat, name, onChange }: { chat: WaChat; name: string; onChange: () => Promise<void> }) {
  const shop = useShop()
  const me = shop.me.email
  const customer = shop.customer(chat.customer_id)
  const [saving, setSaving] = React.useState(false)
  const [newName, setNewName] = React.useState(chat.profile_name)
  const localPhone = /^91\d{10}$/.test(chat.wa_id) ? chat.wa_id.slice(2) : '+' + chat.wa_id

  async function act(fn: () => Promise<unknown>, ok?: string) {
    const r = await shop.run(fn, ok)
    if (r !== undefined) {
      await onChange()
      shop.refreshChats()
    }
  }

  return (
    <div className="card ctl">
      <div className="row">
        <span className="ic g">
          <Icon name="users" />
        </span>
        <span className="t">
          {chat.assigned_to ? (chat.assigned_to === me ? 'You handle this chat' : `${shop.memberName(chat.assigned_to)} handles this chat`) : 'Nobody handles this chat yet'}
          <small>The first person to reply takes the chat</small>
        </span>
      </div>

      <div className="btns">
        {shop.isOwner ? (
          <select
            className="in"
            style={{ width: 'auto', maxWidth: '100%', padding: '6px 10px', fontSize: 14 }}
            value={chat.assigned_to ?? ''}
            onChange={e => act(() => assignChat(chat.id, e.target.value || null), 'Chat assigned')}
            aria-label="Assign to"
          >
            <option value="">Unassigned</option>
            {shop.team.map(t => (
              <option key={t.email} value={t.email}>
                {t.email === me ? 'Me' : t.name || t.email}
              </option>
            ))}
          </select>
        ) : !chat.assigned_to ? (
          <button className="btn sm blue" onClick={() => act(() => assignChat(chat.id, me), 'The chat is yours')}>
            Take
          </button>
        ) : chat.assigned_to === me ? (
          <button className="btn sm" onClick={() => act(() => assignChat(chat.id, null), 'Chat released')}>
            Release
          </button>
        ) : null}
        {customer ? (
          <button className="btn sm" onClick={() => shop.openSheet({ type: 'customer', id: customer.id })}>
            <Icon name="users" />
            {customer.name}: bills, udhaar
          </button>
        ) : null}
        <button
          className={'btn sm' + (chat.status === 'open' ? '' : ' soft')}
          onClick={() => act(() => setChatStatus(chat.id, chat.status === 'open' ? 'closed' : 'open'))}
        >
          {chat.status === 'open' ? 'Close chat' : 'Reopen chat'}
        </button>
      </div>

      {!customer ? (
        <form
          className="btns"
          onSubmit={async e => {
            e.preventDefault()
            if (!newName.trim()) return
            setSaving(true)
            const ok = await shop.run(() => addCustomer({ name: newName.trim(), phone: localPhone, cars: [] }), `${newName.trim()} saved`)
            setSaving(false)
            // The database links this chat to the new customer by phone number.
            if (ok !== undefined) {
              await shop.refresh()
              await onChange()
            }
          }}
        >
          <input
            className="in"
            style={{ flex: 1, minWidth: 0 }}
            value={newName}
            onChange={e => setNewName(e.target.value)}
            placeholder={`Name for ${name}`}
            aria-label="Customer name"
          />
          <button className="btn sm" type="submit" disabled={saving}>
            Save as customer
          </button>
        </form>
      ) : null}
    </div>
  )
}

const TICKS: Record<string, string> = { sent: '✓', delivered: '✓✓', read: '✓✓', failed: '!' }

function Bubble({ m }: { m: WaMessage }) {
  const shop = useShop()
  const media = m.media_id ? '/api/whatsapp/media/' + m.media_id : ''

  if (m.type === 'reaction') {
    return <div className={'msg react ' + (m.direction === 'in' ? 'in' : 'out')}>Reacted {m.body}</div>
  }

  return (
    <div className={'msg ' + m.direction + (m.status === 'failed' ? ' failed' : '')}>
      {m.direction !== 'in' ? (
        <span className="by">
          {m.direction === 'note' ? 'Note · ' : ''}
          {m.sent_by === shop.me.email ? 'You' : shop.memberName(m.sent_by)}
          {m.type === 'template' ? ' · template' : ''}
        </span>
      ) : null}

      {media && (m.type === 'image' || m.type === 'sticker') ? (
        <a href={media} target="_blank" rel="noopener noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="media" src={media} alt={m.body || 'Photo from the customer'} loading="lazy" />
        </a>
      ) : null}
      {media && m.type === 'audio' ? <audio controls preload="none" src={media} /> : null}
      {media && m.type === 'video' ? <video controls preload="none" src={media} /> : null}
      {media && m.type === 'document' ? (
        <a className="file" href={media} target="_blank" rel="noopener noreferrer">
          <Icon name="doc" />
          {m.file_name || 'Document'}
        </a>
      ) : null}

      {m.body ? <Linked text={m.body} /> : null}
      {m.status === 'failed' ? <span className="err">Not sent: {m.error || 'unknown error'}</span> : null}

      <span className="meta">
        {clock(m.sent_at)}
        {m.direction === 'out' ? (
          <span className={'st ' + m.status} title={m.status}>
            {TICKS[m.status] ?? ''}
          </span>
        ) : null}
      </span>
    </div>
  )
}

/** Text with web links made clickable (e.g. a customer's location). */
function Linked({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g)
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer">
            {p}
          </a>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        )
      )}
    </>
  )
}

/** Pick an approved template, fill in its blanks and send it. */
function TemplatePanel({ chatId, name, onSent }: { chatId: string; name: string; onSent: () => Promise<void> }) {
  const shop = useShop()
  const [list, setList] = React.useState<WaTemplate[] | null>(null)
  const [error, setError] = React.useState('')
  const [pick, setPick] = React.useState(0)
  const [values, setValues] = React.useState<Record<string, string>>({})
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    loadTemplates().then(
      r => {
        setList(r.templates)
        setError(r.error ?? '')
      },
      e => {
        setList([])
        setError(friendly(e))
      }
    )
  }, [])

  const t = list?.[pick]
  React.useEffect(() => {
    if (!t) return
    const v: Record<string, string> = {}
    for (const p of t.params) v[p] = /name/i.test(p) ? name : ''
    setValues(v)
  }, [t, name])

  if (list === null) return <Loading />
  if (!list.length) {
    return (
      <div className="note">
        {error || 'No approved templates yet.'} Templates are written and approved in Meta&apos;s WhatsApp Manager; they
        appear here once approved.
      </div>
    )
  }

  const missing = t ? t.params.filter(p => !values[p]?.trim()) : []

  return (
    <div className="card tpl">
      <label className="f">
        Template
        <select className="in" value={pick} onChange={e => setPick(Number(e.target.value))}>
          {list.map((x, i) => (
            <option key={x.name + x.language} value={i}>
              {x.name.replace(/_/g, ' ')} · {x.language}
            </option>
          ))}
        </select>
      </label>
      {t?.params.map(p => (
        <label className="f" key={p}>
          {`Fill in {{${p}}}`}
          <input className="in" value={values[p] ?? ''} onChange={e => setValues(v => ({ ...v, [p]: e.target.value }))} />
        </label>
      ))}
      {t ? <pre className="msg">{templateText(t, values)}</pre> : null}
      <button
        className="btn wa"
        disabled={busy || !t || missing.length > 0}
        onClick={async () => {
          if (!t) return
          setBusy(true)
          const ok = await shop.run(() => sendTemplate(chatId, t, values), 'Template sent')
          setBusy(false)
          if (ok !== undefined) {
            await onSent()
            shop.refreshChats()
          }
        }}
      >
        <Icon name="send" />
        Send template
      </button>
    </div>
  )
}
