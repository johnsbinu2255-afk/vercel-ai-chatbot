'use client'

import * as React from 'react'
import { toast } from 'react-hot-toast'

import { initials } from '@/lib/shop/format'
import {
  addHoliday,
  loadEmployees,
  loadHolidays,
  loadMarks,
  loadRates,
  markAttendance,
  removeHoliday
} from '@/lib/shop/payroll'
import {
  addDays,
  addMonths,
  type AttendanceCount,
  countDays,
  counted,
  dayLabel,
  holidayOf,
  isSunday,
  lastDay,
  monthDays,
  monthLabel,
  monthOf,
  onStaff,
  parseDay,
  shortDay,
  todayKey
} from '@/lib/shop/salary'
import type { Employee, Mark, SalaryRate } from '@/lib/shop/types'
import { friendly, useShop } from '@/components/shop/context'
import { downloadCsv, StaffListSheet, useSaveQueue } from '@/components/shop/staff'
import { Empty, Icon, Loading, OwnerOnly, Sheet, TopBar } from '@/components/shop/ui'

type Tab = 'day' | 'month' | 'year'
/** person id → day → mark */
type Marks = Map<string, Map<string, Mark>>
type Change = { employee_id: string; status: Mark | null }

const LABEL: Record<Mark, string> = { present: 'Present', half: 'Half day', absent: 'Absent' }
const SIGN: Record<Mark, string> = { present: '✓', half: '½', absent: '✗' }
const CODE: Record<Mark, string> = { present: 'P', half: 'H', absent: 'A' }
const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const NONE: Map<string, Mark> = new Map()

/** "2", "1½", "½" */
const halves = (n: number) => (n % 1 ? (Math.floor(n) || '') + '½' : String(n))

function summary(c: AttendanceCount) {
  const parts = [`${c.present} present`]
  if (c.half) parts.push(`${c.half} half`)
  parts.push(`${c.absent} absent`)
  if (c.unmarked) parts.push(`${c.unmarked} not marked`)
  if (c.holidayWork) parts.push(`worked ${halves(c.holidayWork)} holiday${c.holidayWork > 1 ? 's' : ''}`)
  return parts.join(' · ')
}

export default function AttendancePage() {
  const shop = useShop()
  const today = todayKey()
  const thisMonth = monthOf(today)
  const [tab, setTab] = React.useState<Tab>('day')
  const [day, setDay] = React.useState(today)
  const [month, setMonth] = React.useState(thisMonth)
  const [year, setYear] = React.useState(today.slice(0, 4))
  const [people, setPeople] = React.useState<Employee[] | null>(null)
  const [rates, setRates] = React.useState<SalaryRate[]>([])
  const [marks, setMarks] = React.useState<Marks>(new Map())
  const [holidays, setHolidays] = React.useState<Map<string, string>>(new Map())
  const [loaded, setLoaded] = React.useState('')
  const [staffList, setStaffList] = React.useState<false | 'list' | 'new'>(false)
  const [holidayFor, setHolidayFor] = React.useState<string | null>(null)
  const save = useSaveQueue()
  const allowed = shop.can('attendance')
  const owner = shop.isOwner

  // Data for the whole month (or year) on screen, so moving between days doesn't reload.
  const [from, to] =
    tab === 'year'
      ? [year + '-01-01', year + '-12-31']
      : tab === 'month'
      ? [month, lastDay(month)]
      : [monthOf(day), lastDay(monthOf(day))]

  const loadPeople = React.useCallback(() => {
    loadEmployees().then(setPeople, e => toast.error(friendly(e)))
    if (owner) loadRates().then(setRates, () => setRates([]))
  }, [owner])

  const loadRange = React.useCallback(() => {
    let live = true
    Promise.all([loadMarks(from, to), loadHolidays(from, to)]).then(
      ([ms, hs]) => {
        if (!live) return
        const next: Marks = new Map()
        for (const m of ms) {
          if (!next.has(m.employee_id)) next.set(m.employee_id, new Map())
          next.get(m.employee_id)!.set(m.day, m.status)
        }
        setMarks(next)
        setHolidays(new Map(hs.map(h => [h.day, h.name])))
        setLoaded(from + '|' + to)
      },
      e => live && toast.error(friendly(e))
    )
    return () => {
      live = false
    }
  }, [from, to])

  React.useEffect(() => {
    if (allowed) loadPeople()
  }, [allowed, loadPeople])

  React.useEffect(() => {
    if (allowed) return loadRange()
  }, [allowed, loadRange])

  if (!allowed) return <OwnerOnly title="Attendance" />

  const marksOf = (id: string) => marks.get(id) ?? NONE

  function setLocal(day: string, list: Change[]) {
    setMarks(prev => {
      const next: Marks = new Map(prev)
      for (const { employee_id, status } of list) {
        const one = new Map(next.get(employee_id) ?? NONE)
        if (status) one.set(day, status)
        else one.delete(day)
        next.set(employee_id, one)
      }
      return next
    })
  }

  // Shows the change at once and puts it back if saving fails.
  async function mark(day: string, list: Change[], ok?: string) {
    const before = list.map(c => ({ employee_id: c.employee_id, status: marksOf(c.employee_id).get(day) ?? null }))
    setLocal(day, list)
    const done = await shop.run(() => save(() => markAttendance(day, list)), ok)
    if (done === undefined) setLocal(day, before)
  }

  async function dropHoliday(d: string) {
    const ok = await shop.run(() => removeHoliday(d), 'Holiday removed')
    if (ok !== undefined) loadRange()
  }

  const ready = people !== null && loaded === from + '|' + to
  const inRange = (e: Employee, a: string, b: string) => e.start_on <= b && (!e.left_on || e.left_on >= a)

  // ----- Day -----
  function dayView(list: Employee[]) {
    const hol = holidayOf(day, holidays)
    const staff = list.filter(e => onStaff(e, day))
    const c = { present: 0, half: 0, absent: 0, unmarked: 0 }
    for (const e of staff) {
      const m = marksOf(e.id).get(day)
      if (m) c[m]++
      else c.unmarked++
    }
    const unmarked = staff.filter(e => !marksOf(e.id).get(day))
    return (
      <>
        <div className="pnav">
          <button className="back" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}>
            <Icon name="back" />
          </button>
          <b>
            {day === today ? 'Today' : dayLabel(day)}
            {day === today ? <small>{dayLabel(day)}</small> : null}
          </b>
          <button className="back flip" aria-label="Next day" disabled={day >= today} onClick={() => setDay(addDays(day, 1))}>
            <Icon name="back" />
          </button>
        </div>
        {hol ? (
          <div className="note">
            {hol === 'Sunday' ? 'Sunday: shop holiday.' : 'Shop holiday: ' + hol + '.'} Mark only the people who worked.
          </div>
        ) : staff.length ? (
          <div className="count-nums" aria-live="polite">
            <span>
              <b>{c.present}</b> present
            </span>
            <span>
              <b>{c.half}</b> half day
            </span>
            <span>
              <b>{c.absent}</b> absent
            </span>
            <span>
              <b>{c.unmarked}</b> not marked
            </span>
          </div>
        ) : null}
        <div className="card">
          {staff.length ? (
            staff.map(e => {
              const m = marksOf(e.id).get(day)
              const choices: Mark[] = hol ? ['present', 'half'] : ['present', 'half', 'absent']
              return (
                <div className="arow" key={e.id}>
                  <span className="thumb">{initials(e.name)}</span>
                  <span className="t">
                    {e.name}
                    <small>
                      {m ? (hol ? 'Worked: ' : '') + LABEL[m] : hol ? 'Holiday' : 'Not marked'}
                      {day < e.start_on ? ' · counting starts ' + shortDay(e.start_on) : ''}
                    </small>
                  </span>
                  <span className="amark" role="group" aria-label={'Attendance of ' + e.name}>
                    {choices.map(s => (
                      <button
                        key={s}
                        type="button"
                        className={s + (m === s ? ' on' : '')}
                        aria-pressed={m === s}
                        aria-label={LABEL[s] + ': ' + e.name}
                        onClick={() => mark(day, [{ employee_id: e.id, status: m === s ? null : s }])}
                      >
                        {SIGN[s]}
                      </button>
                    ))}
                  </span>
                </div>
              )
            })
          ) : (
            <Empty>Nobody was on the staff list on this day.</Empty>
          )}
        </div>
        {!hol && unmarked.length ? (
          <button
            className="big"
            onClick={() =>
              mark(
                day,
                unmarked.map(e => ({ employee_id: e.id, status: 'present' as Mark })),
                unmarked.length === 1 ? unmarked[0].name + ' marked present' : `${unmarked.length} marked present`
              )
            }
          >
            <Icon name="check" />
            Mark {unmarked.length === staff.length ? 'everyone' : 'the rest'} present
          </button>
        ) : null}
        {owner && !isSunday(day) ? (
          holidays.has(day) ? (
            <button className="link" onClick={() => dropHoliday(day)}>
              Remove this holiday
            </button>
          ) : (
            <button className="link" onClick={() => setHolidayFor(day)}>
              Make this day a shop holiday
            </button>
          )
        ) : null}
        <div className="note">
          Tap ✓ present, ½ half day or ✗ absent. Tap it again to clear. Go back with ‹ to fill in or fix an earlier day.
        </div>
      </>
    )
  }

  // ----- Month -----
  function monthView(list: Employee[]) {
    const days = monthDays(month)
    const shown = list.filter(e => inRange(e, month, lastDay(month)) || marksOf(e.id).size)
    const offset = parseDay(month).getDay()
    const festivals = Array.from(holidays.entries()).filter(([d]) => d >= month && d <= lastDay(month))
    return (
      <>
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
        {shown.length ? (
          shown.map(e => {
            const pm = marksOf(e.id)
            const c = countDays(e, days, pm, holidays, today)
            return (
              <div className="card stack" key={e.id}>
                <div className="mhead">
                  <b>{e.name}</b>
                  <span className="muted">
                    {e.start_on > lastDay(month) ? 'Counting starts ' + shortDay(e.start_on) : summary(c)}
                  </span>
                </div>
                <div className="cal">
                  {WEEK.map((w, i) => (
                    <span className="dh" key={'h' + i}>
                      {w}
                    </span>
                  ))}
                  {Array.from({ length: offset }, (_, i) => (
                    <span key={'b' + i} />
                  ))}
                  {days.map(d => {
                    const m = pm.get(d)
                    const hol = holidayOf(d, holidays)
                    const cls = [
                      'd',
                      m ?? (hol ? 'hol' : ''),
                      d > today ? 'fut' : '',
                      !counted(e, d) ? 'out' : '',
                      d === today ? 'today' : ''
                    ]
                      .filter(Boolean)
                      .join(' ')
                    const label = m ? LABEL[m] : hol ? hol : d > today ? '' : 'not marked'
                    return (
                      <button
                        key={d}
                        className={cls}
                        disabled={d > today}
                        aria-label={`${shortDay(d)}: ${label}`}
                        title={`${shortDay(d)}: ${label}`}
                        onClick={() => {
                          setDay(d)
                          setTab('day')
                        }}
                      >
                        {Number(d.slice(8))}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })
        ) : (
          <Empty>Nobody on the staff list in {monthLabel(month)}.</Empty>
        )}
        <div className="legend">
          <span>
            <i className="present" />
            Present
          </span>
          <span>
            <i className="half" />
            Half day
          </span>
          <span>
            <i className="absent" />
            Absent
          </span>
          <span>
            <i className="hol" />
            Sunday / holiday
          </span>
        </div>
        <div className="sec">
          Holidays besides Sundays
          {owner ? (
            <button onClick={() => setHolidayFor(month === thisMonth ? today : month)}>+ Add holiday</button>
          ) : null}
        </div>
        <div className="card">
          {festivals.length ? (
            festivals.map(([d, name]) => (
              <div className="row" key={d}>
                <span className="t">
                  {name}
                  <small>{dayLabel(d)}</small>
                </span>
                {owner ? (
                  <button className="btn sm red" aria-label={'Remove holiday ' + name} onClick={() => dropHoliday(d)}>
                    ✕
                  </button>
                ) : null}
              </div>
            ))
          ) : (
            <Empty>Only Sundays this month.</Empty>
          )}
        </div>
        <button className="btn" onClick={() => exportMonth(shown)}>
          <Icon name="download" />
          Excel for {monthLabel(month)}
        </button>
      </>
    )
  }

  function exportMonth(shown: Employee[]) {
    const days = monthDays(month)
    const rows: (string | number)[][] = [
      ['Attendance', monthLabel(month)],
      ['Name', ...days.map(d => d.slice(8)), 'Present', 'Half day', 'Absent', 'Not marked', 'Worked on holidays']
    ]
    for (const e of shown) {
      const pm = marksOf(e.id)
      const cells = days.map(d => {
        const m = pm.get(d)
        if (m) return CODE[m]
        if (d > today || !counted(e, d)) return ''
        const hol = holidayOf(d, holidays)
        return hol ? (hol === 'Sunday' ? 'Sun' : 'Hol') : '-'
      })
      const c = countDays(e, days, pm, holidays, today)
      rows.push([e.name, ...cells, c.present, c.half, c.absent, c.unmarked, c.holidayWork])
    }
    rows.push([], ['P = present, H = half day, A = absent, Sun = Sunday, Hol = shop holiday, - = not marked'])
    downloadCsv(`attendance-${month.slice(0, 7)}.csv`, rows)
  }

  // ----- Year -----
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}-01`).filter(
    m => m <= thisMonth
  )

  function yearView(list: Employee[]) {
    const shown = list.filter(e => inRange(e, year + '-01-01', year + '-12-31'))
    return (
      <>
        <div className="pnav">
          <button className="back" aria-label="Previous year" onClick={() => setYear(String(Number(year) - 1))}>
            <Icon name="back" />
          </button>
          <b>{year}</b>
          <button
            className="back flip"
            aria-label="Next year"
            disabled={year >= today.slice(0, 4)}
            onClick={() => setYear(String(Number(year) + 1))}
          >
            <Icon name="back" />
          </button>
        </div>
        {shown.length && months.length ? (
          shown.map(e => {
            const pm = marksOf(e.id)
            // Only the months the person was on the staff list.
            const rows = months
              .filter(m => inRange(e, m, lastDay(m)))
              .map(m => ({ m, c: countDays(e, monthDays(m), pm, holidays, today) }))
            const t = countDays(e, months.flatMap(monthDays), pm, holidays, today)
            return (
              <div className="card stack" key={e.id}>
                <div className="mhead">
                  <b>{e.name}</b>
                  <span className="muted">{summary(t)}</span>
                </div>
                <table className="ytab">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Present</th>
                      <th>Half</th>
                      <th>Absent</th>
                      <th>Not marked</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ m, c }) => (
                      <tr key={m}>
                        <td>{parseDay(m).toLocaleDateString('en-IN', { month: 'short' })}</td>
                        <td>{c.present}</td>
                        <td>{c.half}</td>
                        <td>{c.absent}</td>
                        <td className={c.unmarked ? '' : 'dim'}>{c.unmarked}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>Total</th>
                      <th>{t.present}</th>
                      <th>{t.half}</th>
                      <th>{t.absent}</th>
                      <th>{t.unmarked}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )
          })
        ) : (
          <Empty>Nothing recorded in {year}.</Empty>
        )}
        <button className="btn" onClick={() => exportYear(shown)}>
          <Icon name="download" />
          Excel for {year}
        </button>
      </>
    )
  }

  function exportYear(shown: Employee[]) {
    const rows: (string | number)[][] = [
      ['Attendance', year],
      ['Name', 'Month', 'Working days', 'Present', 'Half day', 'Absent', 'Not marked', 'Worked on holidays']
    ]
    for (const e of shown) {
      for (const m of months) {
        if (!inRange(e, m, lastDay(m))) continue
        const c = countDays(e, monthDays(m), marksOf(e.id), holidays, today)
        rows.push([e.name, monthLabel(m), c.workdays, c.present, c.half, c.absent, c.unmarked, c.holidayWork])
      }
    }
    downloadCsv(`attendance-${year}.csv`, rows)
  }

  const list = people ?? []
  return (
    <>
      <TopBar title="Attendance" sub="Sundays are shop holidays" back="/more" />
      <div className="seg3" role="tablist" aria-label="View">
        {(['day', 'month', 'year'] as Tab[]).map(t => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'day' ? 'Day' : t === 'month' ? 'Month' : 'Year'}
          </button>
        ))}
      </div>
      {!ready ? (
        <Loading />
      ) : !list.length ? (
        <div className="card lockbox">
          <span className="ic g" style={{ width: 56, height: 56 }}>
            <Icon name="users" />
          </span>
          <b>No staff added yet</b>
          {owner ? (
            <button className="btn blue" onClick={() => setStaffList('new')}>
              <Icon name="plus" />
              Add staff
            </button>
          ) : (
            <span className="muted">The owner adds staff in Attendance → Staff list.</span>
          )}
        </div>
      ) : tab === 'day' ? (
        dayView(list)
      ) : tab === 'month' ? (
        monthView(list)
      ) : (
        yearView(list)
      )}
      {owner && list.length ? (
        <button className="btn" onClick={() => setStaffList('list')}>
          <Icon name="users" />
          Staff list and salaries
        </button>
      ) : null}
      {staffList ? (
        <StaffListSheet
          employees={list}
          rates={rates}
          startWithNew={staffList === 'new'}
          onClose={() => setStaffList(false)}
          onChanged={loadPeople}
        />
      ) : null}
      {holidayFor ? (
        <HolidaySheet
          day={holidayFor}
          max={today.slice(0, 4) + '-12-31'}
          onClose={() => setHolidayFor(null)}
          onSave={async (d, name) => {
            if (isSunday(d)) return toast.error('Sundays are already holidays')
            const ok = await shop.run(() => addHoliday(d, name), 'Holiday saved')
            if (ok !== undefined) {
              setHolidayFor(null)
              loadRange()
            }
          }}
        />
      ) : null}
    </>
  )
}

function HolidaySheet({
  day,
  max,
  onClose,
  onSave
}: {
  day: string
  max: string
  onClose: () => void
  onSave: (day: string, name: string) => void
}) {
  const [d, setD] = React.useState(day)
  const [name, setName] = React.useState('')
  return (
    <Sheet title="Shop holiday" onClose={onClose}>
      <form
        className="fg"
        onSubmit={e => {
          e.preventDefault()
          if (!d) return toast.error('Choose a day')
          onSave(d, name)
        }}
      >
        <label className="f">
          Day
          <input className="in" type="date" value={d} max={max} onChange={e => setD(e.target.value)} />
        </label>
        <label className="f">
          Name
          <input className="in" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Onam" autoFocus />
        </label>
        <div className="full note">Nobody is marked absent on a shop holiday. Pay is not cut for it.</div>
        <div className="full">
          <button className="big blue" type="submit">
            Save holiday
          </button>
        </div>
      </form>
    </Sheet>
  )
}
