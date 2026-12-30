'use client'

import * as React from 'react'
import { toast } from 'react-hot-toast'

import { saveSettings } from '@/lib/shop/api'
import { initials, num, rs } from '@/lib/shop/format'
import {
  deleteSalaryMove,
  giveAdvance,
  loadEmployees,
  loadHolidays,
  loadMarks,
  loadRates,
  loadSalaryMoves,
  paySalary
} from '@/lib/shop/payroll'
import {
  addMonths,
  dayOfTime,
  daysInMonth,
  lastDay,
  type MonthPay,
  monthLabel,
  monthOf,
  onStaff,
  salaryLedger,
  shortDay,
  shortMonth,
  todayKey
} from '@/lib/shop/salary'
import type { Employee, Expense, Mark, PayMode, SalaryRate } from '@/lib/shop/types'
import { friendly, useShop } from '@/components/shop/context'
import { downloadCsv, StaffListSheet } from '@/components/shop/staff'
import { Empty, Icon, Loading, OwnerOnly, Sheet, TopBar } from '@/components/shop/ui'

const QUICK = [500, 1000, 1500, 2000, 5000]
const who = (email: string) => email.split('@')[0]
const halves = (n: number) => (n % 1 ? (Math.floor(n) || '') + '½' : String(n))
const plural = (n: number, w: string) => `${halves(n)} ${w}${n > 1 ? 's' : ''}`

export default function AdvancesPage() {
  const shop = useShop()
  const allowed = shop.can('advances')
  const owner = shop.isOwner
  const today = todayKey()
  const thisMonth = monthOf(today)
  const [month, setMonth] = React.useState(thisMonth)
  const [people, setPeople] = React.useState<Employee[] | null>(null)
  const [rates, setRates] = React.useState<SalaryRate[]>([])
  const [moves, setMoves] = React.useState<Expense[]>([])
  const [absences, setAbsences] = React.useState<Map<string, Map<string, Mark>>>(new Map())
  const [holidays, setHolidays] = React.useState<Map<string, string>>(new Map())
  const [giving, setGiving] = React.useState<string | null>(null)
  const [paying, setPaying] = React.useState<{ e: Employee; pay: MonthPay } | null>(null)
  const [staffList, setStaffList] = React.useState<false | 'list' | 'new'>(false)
  const [open, setOpen] = React.useState<string[]>([])
  const [savingCut, setSavingCut] = React.useState(false)

  const load = React.useCallback(async () => {
    try {
      const [ps, mv] = await Promise.all([loadEmployees(), loadSalaryMoves()])
      if (owner && ps.length) {
        const first = ps.reduce((a, e) => (e.start_on < a ? e.start_on : a), ps[0].start_on)
        const [r, ms, hs] = await Promise.all([loadRates(), loadMarks(first, today, true), loadHolidays(first, today)])
        const byPerson = new Map<string, Map<string, Mark>>()
        for (const m of ms) {
          if (!byPerson.has(m.employee_id)) byPerson.set(m.employee_id, new Map())
          byPerson.get(m.employee_id)!.set(m.day, m.status)
        }
        setRates(r)
        setAbsences(byPerson)
        setHolidays(new Map(hs.map(h => [h.day, h.name])))
      }
      setMoves(mv)
      setPeople(ps)
    } catch (e) {
      toast.error(friendly(e))
    }
  }, [owner, today])

  React.useEffect(() => {
    if (allowed) load()
  }, [allowed, load])

  if (!allowed) return <OwnerOnly title="Salary advance" />

  const list = people ?? []
  const cutAbsent = shop.settings.salary_cut_absent !== false
  const monthEnd = lastDay(month)
  const working = list.filter(e => onStaff(e, today))
  const inMonth = (e: Employee) => e.start_on <= monthEnd && (!e.left_on || e.left_on >= month)

  function payFor(e: Employee): MonthPay | null {
    const ledger = salaryLedger({
      employee: e,
      rates: rates.filter(r => r.employee_id === e.id),
      marks: absences.get(e.id) ?? new Map(),
      holidays,
      moves: moves.filter(m => m.employee_id === e.id),
      cutAbsent,
      until: month,
      today
    })
    const last = ledger[ledger.length - 1]
    return last && last.month === month ? last : null
  }

  const advancesIn = (e: Employee) =>
    moves.filter(m => m.employee_id === e.id && m.salary_kind === 'advance' && monthOf(dayOfTime(m.created_at)) === month)

  async function remove(m: Expense, name: string) {
    const what = m.salary_kind === 'advance' ? 'advance' : 'salary payment'
    if (!window.confirm(`Delete this ${what} of ${rs(m.amount)} to ${name}?`)) return
    const ok = await shop.run(() => deleteSalaryMove(m.id), 'Deleted')
    if (ok !== undefined) load()
  }

  async function toggleCut() {
    setSavingCut(true)
    const ok = await shop.run(
      () => saveSettings({ salary_cut_absent: !cutAbsent }),
      cutAbsent ? 'Absent days no longer cut pay' : 'Absent days cut pay again'
    )
    if (ok !== undefined) await shop.refresh()
    setSavingCut(false)
  }

  function exportYear() {
    const y = month.slice(0, 4)
    const names = new Map(list.map(e => [e.id, e.name]))
    const rows: (string | number)[][] = [
      ['Salary advances and payments', y],
      ['Date', 'Name', 'Type', 'For month', 'Amount', 'Paid by', 'Note', 'Entered by']
    ]
    for (const m of moves) {
      const d = dayOfTime(m.created_at)
      if (d.slice(0, 4) !== y) continue
      rows.push([
        shortDay(d),
        names.get(m.employee_id ?? '') ?? '',
        m.salary_kind === 'advance' ? 'Advance' : 'Salary',
        m.salary_kind === 'salary' && m.salary_month ? shortMonth(m.salary_month) : '',
        m.amount,
        m.mode.toUpperCase(),
        m.note,
        who(m.created_by)
      ])
    }
    downloadCsv(`salary-advances-${y}.csv`, rows)
  }

  const moveRow = (m: Expense, name: string) => (
    <div className="row" key={m.id}>
      <span className="t">
        {shortDay(dayOfTime(m.created_at))}
        <small>
          {m.mode.toUpperCase()}
          {m.note ? ' · ' + m.note : ''}
          {owner && m.created_by && m.created_by !== shop.me.email ? ' · by ' + who(m.created_by) : ''}
        </small>
      </span>
      <span className="r">{rs(m.amount)}</span>
      {owner ? (
        <button
          className="btn sm red"
          aria-label={`Delete ${m.salary_kind === 'advance' ? 'advance' : 'payment'} of ${rs(m.amount)} to ${name}`}
          onClick={() => remove(m, name)}
        >
          ✕
        </button>
      ) : null}
    </div>
  )

  const toggle = (key: string) => setOpen(o => (o.includes(key) ? o.filter(k => k !== key) : [...o, key]))

  // ----- the owner's month: salary, cut, advances, balance -----
  function ownerCard(e: Employee, pay: MonthPay) {
    const key = e.id + month
    const last = pay.advances[pay.advances.length - 1]
    return (
      <div className="card pcard" key={e.id}>
        <div className="phead">
          <span className="thumb">{initials(e.name)}</span>
          <span className="t">
            {e.name}
            <small>
              {pay.rate ? rs(pay.rate) + ' a month' : 'Salary not set'}
              {e.left_on && e.left_on <= monthEnd ? ' · left ' + shortDay(e.left_on) : ''}
            </small>
          </span>
          {onStaff(e, today) ? (
            <button className="btn sm soft" onClick={() => setGiving(e.id)}>
              + Advance
            </button>
          ) : null}
        </div>
        {!pay.rate ? (
          <button className="btn" onClick={() => setStaffList('list')}>
            Set {e.name}&apos;s salary
          </button>
        ) : null}
        <div>
          <div className="row">
            <span className="t">
              Salary
              {pay.partDays !== null ? (
                <small>
                  {pay.partDays} of {daysInMonth(month)} days
                </small>
              ) : null}
            </span>
            <span className="r">{rs(pay.earned)}</span>
          </div>
          {pay.absentDays ? (
            <div className="row">
              <span className="t">
                Absent {plural(pay.absentDays, 'day')}
                <small>{cutAbsent ? `1 day = ${rs(pay.rate / 30)} (salary ÷ 30)` : 'Pay is not cut (switched off below)'}</small>
              </span>
              <span className="r minus">{cutAbsent ? '− ' + rs(pay.cut) : '—'}</span>
            </div>
          ) : null}
          {pay.carry ? (
            <div className="row">
              <span className="t">
                {pay.carry > 0 ? 'Not paid from last month' : 'Took extra last month'}
                <small>Brought from {monthLabel(addMonths(month, -1))}</small>
              </span>
              <span className={'r' + (pay.carry < 0 ? ' minus' : '')}>
                {pay.carry > 0 ? '+ ' : '− '}
                {rs(Math.abs(pay.carry))}
              </span>
            </div>
          ) : null}
          <button className="row" onClick={() => toggle(key)} aria-expanded={open.includes(key)}>
            <span className="t">
              Advances
              <small>
                {pay.advances.length
                  ? `${pay.advances.length} this month · last ${rs(last.amount)} on ${shortDay(dayOfTime(last.created_at))}`
                  : 'None this month'}
              </small>
            </span>
            <span className="r minus">− {rs(pay.advanceTotal)}</span>
            {pay.advances.length ? <span className="chev">{open.includes(key) ? '▾' : '›'}</span> : null}
          </button>
          {open.includes(key) ? <div className="sub">{pay.advances.map(a => moveRow(a, e.name))}</div> : null}
          {pay.payments.length ? (
            <>
              <div className="row">
                <span className="t">Salary paid</span>
                <span className="r minus">− {rs(pay.paidTotal)}</span>
              </div>
              <div className="sub">{pay.payments.map(p => moveRow(p, e.name))}</div>
            </>
          ) : null}
          <div className={'row total' + (pay.balance < 0 ? ' neg' : '')}>
            <span className="t">
              {pay.balance < 0 ? 'Took more than salary' : 'Balance to pay'}
              <small>
                {pay.balance < 0
                  ? 'Comes off next month'
                  : pay.balance === 0
                  ? 'Fully paid'
                  : month === thisMonth
                  ? 'Month not over yet'
                  : ''}
              </small>
            </span>
            <span className="r">{rs(Math.abs(pay.balance))}</span>
          </div>
        </div>
        {pay.balance > 0 && month <= thisMonth ? (
          <button className="btn blue full" onClick={() => setPaying({ e, pay })}>
            Pay salary…
          </button>
        ) : null}
      </div>
    )
  }

  // ----- staff with the switch on: advances only -----
  function staffCard(e: Employee) {
    const adv = advancesIn(e)
    return (
      <div className="card pcard" key={e.id}>
        <div className="phead">
          <span className="thumb">{initials(e.name)}</span>
          <span className="t">
            {e.name}
            <small>
              {adv.length ? `${adv.length} advance${adv.length > 1 ? 's' : ''} this month` : 'No advances this month'}
            </small>
          </span>
          {onStaff(e, today) ? (
            <button className="btn sm soft" onClick={() => setGiving(e.id)}>
              + Advance
            </button>
          ) : null}
        </div>
        {adv.length ? (
          <div>
            {adv.map(a => moveRow(a, e.name))}
            <div className="row total">
              <span className="t">Advances this month</span>
              <span className="r">{rs(adv.reduce((t, a) => t + a.amount, 0))}</span>
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  const pays = owner ? list.map(e => ({ e, pay: payFor(e) })).filter((x): x is { e: Employee; pay: MonthPay } => !!x.pay) : []
  const shownPays = pays.filter(
    ({ e, pay }) => inMonth(e) || pay.balance !== 0 || pay.advances.length || pay.payments.length
  )
  const notStarted = owner ? list.filter(e => inMonth(e) && !pays.some(p => p.e.id === e.id)) : []
  const staffShown = owner ? [] : list.filter(e => inMonth(e) || advancesIn(e).length)

  return (
    <>
      <TopBar title="Salary advance" sub={owner ? 'Advances and balance to pay' : 'Record advances'} back="/more" />
      {people === null ? (
        <Loading />
      ) : !list.length ? (
        <div className="card lockbox">
          <span className="ic a" style={{ width: 56, height: 56 }}>
            <Icon name="cash" />
          </span>
          <b>No staff added yet</b>
          {owner ? (
            <button className="btn blue" onClick={() => setStaffList('new')}>
              <Icon name="plus" />
              Add staff
            </button>
          ) : (
            <span className="muted">The owner adds staff and their salaries.</span>
          )}
        </div>
      ) : (
        <>
          {working.length ? (
            <button className="big blue" onClick={() => setGiving('')}>
              <Icon name="plus" />
              Give advance
            </button>
          ) : null}
          <div className="pnav">
            <button className="back" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
              <Icon name="back" />
            </button>
            <b>{monthLabel(month)}</b>
            <button
              className="back flip"
              aria-label="Next month"
              disabled={month >= thisMonth}
              onClick={() => setMonth(addMonths(month, 1))}
            >
              <Icon name="back" />
            </button>
          </div>
          {owner && shownPays.length ? (
            <div className="kp">
              <div className="card">
                <div className="k">Salaries</div>
                <div className="v">{rs(shownPays.reduce((t, x) => t + x.pay.earned - x.pay.cut, 0))}</div>
              </div>
              <div className="card">
                <div className="k">Advances</div>
                <div className="v">{rs(shownPays.reduce((t, x) => t + x.pay.advanceTotal, 0))}</div>
              </div>
              <div className="card">
                <div className="k">To pay</div>
                <div className="v">{rs(shownPays.reduce((t, x) => t + Math.max(0, x.pay.balance), 0))}</div>
              </div>
            </div>
          ) : null}
          {owner ? shownPays.map(({ e, pay }) => ownerCard(e, pay)) : staffShown.map(staffCard)}
          {notStarted.map(e => (
            <div className="card row" key={e.id} style={{ padding: '12px 14px' }}>
              <span className="t">
                {e.name}
                <small>Counting starts {shortDay(e.start_on)}</small>
              </span>
            </div>
          ))}
          {(owner ? !shownPays.length && !notStarted.length : !staffShown.length) ? (
            <Empty>Nobody on the staff list in {monthLabel(month)}.</Empty>
          ) : null}
          {owner ? (
            <>
              <div className="card">
                <div className="row">
                  <span className="t">
                    Cut pay for absent days
                    <small className="wrap">
                      1 day&apos;s pay = monthly salary ÷ 30. A half day cuts half. Sundays and shop holidays are paid.
                    </small>
                  </span>
                  <button
                    className="switch"
                    role="switch"
                    aria-checked={cutAbsent}
                    aria-label="Cut pay for absent days"
                    disabled={savingCut}
                    onClick={toggleCut}
                  />
                </div>
              </div>
              <div className="btns">
                <button className="btn" onClick={() => setStaffList('list')}>
                  <Icon name="users" />
                  Staff list and salaries
                </button>
                <button className="btn" onClick={exportYear}>
                  <Icon name="download" />
                  Excel for {month.slice(0, 4)}
                </button>
              </div>
              <div className="note">
                Advances and salary payments are also saved in Expenses under Salary, so cash ones come out of
                today&apos;s closing.
              </div>
            </>
          ) : null}
        </>
      )}
      {giving !== null ? (
        <AdvanceSheet
          people={working}
          preset={giving}
          onClose={() => setGiving(null)}
          onSave={async a => {
            const name = list.find(e => e.id === a.employee_id)?.name ?? ''
            const ok = await shop.run(() => giveAdvance(a), `Advance ${rs(a.amount)} to ${name} saved`)
            if (ok !== undefined) {
              setGiving(null)
              load()
            }
          }}
        />
      ) : null}
      {paying ? (
        <PaySheet
          employee={paying.e}
          pay={paying.pay}
          onClose={() => setPaying(null)}
          onSave={async p => {
            const ok = await shop.run(
              () => paySalary({ ...p, employee_id: paying.e.id, month: paying.pay.month }),
              `Salary ${rs(p.amount)} to ${paying.e.name} saved`
            )
            if (ok !== undefined) {
              setPaying(null)
              load()
            }
          }}
        />
      ) : null}
      {staffList ? (
        <StaffListSheet
          employees={list}
          rates={rates}
          startWithNew={staffList === 'new'}
          onClose={() => setStaffList(false)}
          onChanged={load}
        />
      ) : null}
    </>
  )
}

function ModeButtons({ mode, setMode }: { mode: PayMode; setMode: (m: PayMode) => void }) {
  return (
    <div className="pays" style={{ gridTemplateColumns: '1fr 1fr' }}>
      {(['cash', 'upi'] as PayMode[]).map(m => (
        <button key={m} type="button" className={'pay' + (mode === m ? ' on' : '')} aria-pressed={mode === m} onClick={() => setMode(m)}>
          {m === 'cash' ? 'Cash' : 'UPI'}
        </button>
      ))}
    </div>
  )
}

function AdvanceSheet({
  people,
  preset,
  onClose,
  onSave
}: {
  people: Employee[]
  preset: string
  onClose: () => void
  onSave: (a: { employee_id: string; amount: number; mode: PayMode; note: string; day: string }) => Promise<void>
}) {
  const today = todayKey()
  const [person, setPerson] = React.useState(preset || (people.length === 1 ? people[0].id : ''))
  const [amount, setAmount] = React.useState('')
  const [day, setDay] = React.useState(today)
  const [mode, setMode] = React.useState<PayMode>('cash')
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  return (
    <Sheet title="Give advance" onClose={onClose}>
      <div className="sec">Who</div>
      <div className="chips wrap" role="group" aria-label="Who">
        {people.map(p => (
          <button key={p.id} type="button" className={'chip' + (person === p.id ? ' on' : '')} aria-pressed={person === p.id} onClick={() => setPerson(p.id)}>
            {p.name}
          </button>
        ))}
      </div>
      <form
        className="fg"
        onSubmit={async e => {
          e.preventDefault()
          if (!person) return toast.error('Choose who took the advance')
          if (num(amount) <= 0) return toast.error('Type the amount')
          if (!day || day > today) return toast.error('Choose a day up to today')
          setBusy(true)
          await onSave({ employee_id: person, amount: num(amount), mode, note, day })
          setBusy(false)
        }}
      >
        <label className="f full">
          Amount ₹
          <input className="in" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" aria-label="Advance amount" />
        </label>
        <div className="full chips wrap">
          {QUICK.map(v => (
            <button key={v} type="button" className={'chip' + (num(amount) === v ? ' on' : '')} onClick={() => setAmount(String(v))}>
              {rs(v)}
            </button>
          ))}
        </div>
        <label className="f">
          Day
          <input className="in" type="date" value={day} max={today} onChange={e => setDay(e.target.value)} aria-label="Day of the advance" />
        </label>
        <label className="f">
          Note
          <input className="in" value={note} onChange={e => setNote(e.target.value)} placeholder="optional" />
        </label>
        <div className="full">
          <ModeButtons mode={mode} setMode={setMode} />
        </div>
        <div className="full">
          <button className="big blue" type="submit" disabled={busy}>
            {busy ? 'Saving…' : num(amount) > 0 ? `Save advance of ${rs(num(amount))}` : 'Save advance'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}

function PaySheet({
  employee,
  pay,
  onClose,
  onSave
}: {
  employee: Employee
  pay: MonthPay
  onClose: () => void
  onSave: (p: { amount: number; mode: PayMode; note: string; day: string }) => Promise<void>
}) {
  const today = todayKey()
  const [amount, setAmount] = React.useState(String(pay.balance))
  const [day, setDay] = React.useState(today)
  const [mode, setMode] = React.useState<PayMode>('cash')
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const left = Math.round((pay.balance - num(amount)) * 100) / 100
  return (
    <Sheet title={`Pay ${employee.name}`} onClose={onClose}>
      <div className="card">
        <div className="row">
          <span className="t">
            Balance for {monthLabel(pay.month)}
            <small>Salary − absent days − advances{pay.carry ? ' ± last month' : ''}</small>
          </span>
          <span className="r">{rs(pay.balance)}</span>
        </div>
      </div>
      <form
        className="fg"
        onSubmit={async e => {
          e.preventDefault()
          if (num(amount) <= 0) return toast.error('Type the amount')
          if (!day || day > today) return toast.error('Choose a day up to today')
          setBusy(true)
          await onSave({ amount: num(amount), mode, note, day })
          setBusy(false)
        }}
      >
        <label className="f">
          Amount ₹
          <input className="in" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} aria-label="Salary amount" />
        </label>
        <label className="f">
          Day
          <input className="in" type="date" value={day} max={today} onChange={e => setDay(e.target.value)} />
        </label>
        <div className="full">
          <ModeButtons mode={mode} setMode={setMode} />
        </div>
        <label className="f full">
          Note
          <input className="in" value={note} onChange={e => setNote(e.target.value)} placeholder="optional" />
        </label>
        {num(amount) > 0 && left !== 0 ? (
          <div className="full note">
            {left > 0
              ? `${rs(left)} stays unpaid and carries to next month.`
              : `${rs(-left)} more than the balance: it comes off next month.`}
          </div>
        ) : null}
        <div className="full">
          <button className="big" type="submit" disabled={busy}>
            {busy ? 'Saving…' : `Paid ${num(amount) > 0 ? rs(num(amount)) : ''}`}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
