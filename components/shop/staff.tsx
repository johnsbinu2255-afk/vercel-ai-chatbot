'use client'

import * as React from 'react'
import { toast } from 'react-hot-toast'

import { csv, num, rs } from '@/lib/shop/format'
import { saveEmployee } from '@/lib/shop/payroll'
import { monthOf, rateFor, shortDay, shortMonth, todayKey } from '@/lib/shop/salary'
import type { Employee, SalaryRate } from '@/lib/shop/types'
import { useShop } from '@/components/shop/context'
import { Empty, Icon, Sheet } from '@/components/shop/ui'

/** Download rows as a .csv file that opens in Excel. */
export function downloadCsv(name: string, rows: (string | number)[][]) {
  // The BOM makes Excel read ₹ and other characters correctly.
  const blob = new Blob(['\ufeff' + csv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Runs saves one after another, so quick taps reach the database in the order they were made
 * (the last tap always wins).
 */
export function useSaveQueue() {
  const chain = React.useRef<Promise<unknown>>(Promise.resolve())
  return React.useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.current.then(fn, fn)
    chain.current = next.catch(() => undefined)
    return next
  }, [])
}

const ratesOf = (rates: SalaryRate[], id: string) => rates.filter(r => r.employee_id === id)

/** Owner: the people on the payroll, with their salaries. Add, edit, or mark that someone left. */
export function StaffListSheet({
  employees,
  rates,
  startWithNew,
  onClose,
  onChanged
}: {
  employees: Employee[]
  rates: SalaryRate[]
  startWithNew?: boolean
  onClose: () => void
  onChanged: () => void
}) {
  const [editing, setEditing] = React.useState<Employee | 'new' | null>(startWithNew ? 'new' : null)
  const month = monthOf(todayKey())
  const working = employees.filter(e => !e.left_on || e.left_on >= todayKey())
  const left = employees.filter(e => !working.includes(e))

  if (editing) {
    const e = editing === 'new' ? null : editing
    return (
      <Sheet title={e ? 'Edit ' + e.name : 'Add staff'} onClose={onClose}>
        <EmployeeForm
          employee={e}
          rate={e ? rateFor(ratesOf(rates, e.id), month) : 0}
          onCancel={() => (startWithNew && !e ? onClose() : setEditing(null))}
          onSaved={() => {
            onChanged()
            setEditing(null)
          }}
        />
      </Sheet>
    )
  }

  const row = (e: Employee) => {
    const rate = rateFor(ratesOf(rates, e.id), month)
    return (
      <button className="row" key={e.id} onClick={() => setEditing(e)}>
        <span className="t">
          {e.name}
          <small>
            {rate ? rs(rate) + ' a month' : 'Salary not set'}
            {e.left_on ? ' · left on ' + shortDay(e.left_on) : ' · from ' + shortDay(e.start_on)}
          </small>
        </span>
        <span className="chev">›</span>
      </button>
    )
  }

  return (
    <Sheet title="Staff list" onClose={onClose}>
      <div className="card">{working.length ? working.map(row) : <Empty>No staff added yet.</Empty>}</div>
      {left.length ? (
        <>
          <div className="sec">Left the shop</div>
          <div className="card">{left.map(row)}</div>
        </>
      ) : null}
      <button className="big blue" onClick={() => setEditing('new')}>
        <Icon name="plus" />
        Add person
      </button>
      <div className="note">
        Staff here don&apos;t need to sign in to the app. Each person has their own salary. To give a raise, edit the
        person and choose the month it starts.
      </div>
    </Sheet>
  )
}

function EmployeeForm({
  employee,
  rate,
  onCancel,
  onSaved
}: {
  employee: Employee | null
  rate: number
  onCancel: () => void
  onSaved: () => void
}) {
  const shop = useShop()
  const today = todayKey()
  const thisMonth = monthOf(today)
  const [name, setName] = React.useState(employee?.name ?? '')
  const [phone, setPhone] = React.useState(employee?.phone ?? '')
  const [salary, setSalary] = React.useState(employee && rate ? String(rate) : '')
  const [from, setFrom] = React.useState(thisMonth.slice(0, 7))
  const [start, setStart] = React.useState(employee?.start_on ?? thisMonth)
  const [hasLeft, setHasLeft] = React.useState(!!employee?.left_on)
  const [left, setLeft] = React.useState(employee?.left_on ?? today)
  const [busy, setBusy] = React.useState(false)
  const salaryChanged = salary.trim() !== '' && num(salary) !== rate

  async function save(ev: React.FormEvent) {
    ev.preventDefault()
    if (!name.trim()) return toast.error('Type a name')
    if (salary.trim() !== '' && num(salary) < 0) return toast.error('Salary cannot be negative')
    if (!start) return toast.error('Choose the day counting starts')
    if (hasLeft && left < start) return toast.error('The leaving day is before the start day')
    setBusy(true)
    const ok = await shop.run(
      () =>
        saveEmployee({
          id: employee?.id,
          name: name.trim(),
          phone: phone.trim(),
          start_on: start,
          left_on: hasLeft ? left : null,
          ...(salaryChanged ? { salary: num(salary), salary_from: (from || thisMonth.slice(0, 7)) + '-01' } : {})
        }),
      employee ? 'Saved' : name.trim() + ' added'
    )
    setBusy(false)
    if (ok !== undefined) onSaved()
  }

  return (
    <form className="fg" onSubmit={save}>
      <label className="f full">
        Name
        <input className="in" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Ashwin" autoFocus={!employee} />
      </label>
      <label className="f">
        Monthly salary ₹
        <input
          className="in"
          inputMode="decimal"
          value={salary}
          onChange={e => setSalary(e.target.value)}
          placeholder="e.g. 15000"
          aria-label="Monthly salary"
        />
      </label>
      <label className="f">
        Phone
        <input className="in" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="optional" />
      </label>
      {employee && salaryChanged ? (
        <label className="f full">
          New salary counts from
          <input className="in" type="month" value={from} onChange={e => setFrom(e.target.value)} aria-label="New salary counts from" />
          <span className="muted" style={{ fontWeight: 500 }}>
            Months before {shortMonth((from || thisMonth.slice(0, 7)) + '-01')} keep {rate ? rs(rate) : 'the old salary'}.
          </span>
        </label>
      ) : null}
      <label className="f full">
        Salary and attendance count from
        <input className="in" type="date" value={start} onChange={e => setStart(e.target.value)} aria-label="Counting starts on" />
        <span className="muted" style={{ fontWeight: 500 }}>
          Joined in the middle of a month? Choose the joining day and that month is paid for the days worked.
        </span>
      </label>
      {employee ? (
        <div className="full">
          <div className="row">
            <span className="t">
              Has left the shop
              <small>Their records stay. They drop off the daily list.</small>
            </span>
            <button
              type="button"
              className="switch"
              role="switch"
              aria-checked={hasLeft}
              aria-label="Has left the shop"
              onClick={() => setHasLeft(v => !v)}
            />
          </div>
          {hasLeft ? (
            <label className="f">
              Last working day
              <input className="in" type="date" value={left} max={today} onChange={e => setLeft(e.target.value)} />
            </label>
          ) : null}
        </div>
      ) : null}
      <div className="full btns">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn blue" style={{ flex: 1 }} type="submit" disabled={busy}>
          {busy ? 'Saving…' : employee ? 'Save' : 'Add'}
        </button>
      </div>
    </form>
  )
}
