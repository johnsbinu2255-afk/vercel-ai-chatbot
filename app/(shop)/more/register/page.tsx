'use client'

import * as React from 'react'
import { toast } from 'react-hot-toast'

import { loadEmployees, loadHolidays, loadMarks, markAttendance } from '@/lib/shop/payroll'
import {
  addMonths,
  countDays,
  holidayOf,
  lastDay,
  monthDays,
  monthLabel,
  monthOf,
  parseDay,
  shortDay,
  todayKey
} from '@/lib/shop/salary'
import type { Employee, Mark } from '@/lib/shop/types'
import { friendly, useShop } from '@/components/shop/context'
import { downloadCsv, useSaveQueue } from '@/components/shop/staff'
import { Icon, Loading, OwnerOnly, TopBar } from '@/components/shop/ui'

/** person id → day → mark */
type Marks = Map<string, Map<string, Mark>>

// Each tap moves a box on: empty → ✓ → ½ → ✗ → empty.
const NEXT: Record<Mark | 'none', Mark | null> = { none: 'present', present: 'half', half: 'absent', absent: null }
const SIGN: Record<Mark, string> = { present: '✓', half: '½', absent: '✗' }
const LABEL: Record<Mark, string> = { present: 'present', half: 'half day', absent: 'absent' }
const CODE: Record<Mark, string> = { present: 'P', half: 'H', absent: 'A' }
const NONE: Map<string, Mark> = new Map()

const weekday = (d: string) => parseDay(d).toLocaleDateString('en-IN', { weekday: 'short' })

/**
 * The month as one sheet, like a paper attendance register: days down the side, one column
 * per person. Sundays and shop holidays are greyed out. Uses the same records as Attendance.
 */
export default function MonthlyAttendancePage() {
  const shop = useShop()
  const allowed = shop.can('attendance')
  const today = todayKey()
  const thisMonth = monthOf(today)
  const [month, setMonth] = React.useState(thisMonth)
  const [people, setPeople] = React.useState<Employee[] | null>(null)
  const [marks, setMarks] = React.useState<Marks>(new Map())
  const [holidays, setHolidays] = React.useState<Map<string, string>>(new Map())
  const [loaded, setLoaded] = React.useState('')
  const save = useSaveQueue()

  React.useEffect(() => {
    if (allowed) loadEmployees().then(setPeople, e => toast.error(friendly(e)))
  }, [allowed])

  const loadMonth = React.useCallback(() => {
    let live = true
    const end = lastDay(month)
    Promise.all([loadMarks(month, end), loadHolidays(month, end)]).then(
      ([ms, hs]) => {
        if (!live) return
        const next: Marks = new Map()
        for (const m of ms) {
          if (!next.has(m.employee_id)) next.set(m.employee_id, new Map())
          next.get(m.employee_id)!.set(m.day, m.status)
        }
        setMarks(next)
        setHolidays(new Map(hs.map(h => [h.day, h.name])))
        setLoaded(month)
      },
      e => live && toast.error(friendly(e))
    )
    return () => {
      live = false
    }
  }, [month])

  React.useEffect(() => {
    if (allowed) return loadMonth()
  }, [allowed, loadMonth])

  if (!allowed) return <OwnerOnly title="Monthly attendance" />

  const days = monthDays(month)
  // Everyone who hadn't left before this month.
  const cols = (people ?? []).filter(e => !e.left_on || e.left_on >= month)
  const later = cols.filter(e => e.start_on > month)
  const marksOf = (id: string) => marks.get(id) ?? NONE

  function setLocal(id: string, day: string, status: Mark | null) {
    setMarks(prev => {
      const next: Marks = new Map(prev)
      const one = new Map(next.get(id) ?? NONE)
      if (status) one.set(day, status)
      else one.delete(day)
      next.set(id, one)
      return next
    })
  }

  async function tap(e: Employee, day: string) {
    const status = NEXT[marksOf(e.id).get(day) ?? 'none']
    setLocal(e.id, day, status)
    const ok = await shop.run(() => save(() => markAttendance(day, [{ employee_id: e.id, status }])))
    // If saving failed, show what is really saved.
    if (ok === undefined) loadMonth()
  }

  function exportSheet() {
    const totals = cols.map(e => countDays(e, days, marksOf(e.id), holidays, today))
    const rows: (string | number)[][] = [['Monthly attendance', monthLabel(month)], ['Day', ...cols.map(e => e.name)]]
    for (const d of days) {
      const hol = holidayOf(d, holidays)
      rows.push([
        `${Number(d.slice(8))} ${weekday(d)}`,
        ...cols.map(e => {
          const m = marksOf(e.id).get(d)
          return m ? CODE[m] : hol ?? ''
        })
      ])
    }
    rows.push(
      [],
      ['Present', ...totals.map(t => t.present)],
      ['Half day', ...totals.map(t => t.half)],
      ['Absent', ...totals.map(t => t.absent)],
      ['Not marked', ...totals.map(t => t.unmarked)],
      [],
      ['P = present, H = half day, A = absent']
    )
    downloadCsv(`monthly-attendance-${month.slice(0, 7)}.csv`, rows)
  }

  const ready = people !== null && loaded === month

  return (
    <>
      <TopBar title="Monthly attendance" sub="Tap a box to mark. Sundays are off." back="/more" />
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
      {!ready ? (
        <Loading />
      ) : !cols.length ? (
        <div className="card lockbox">
          <span className="ic b" style={{ width: 56, height: 56 }}>
            <Icon name="users" />
          </span>
          <b>No staff in {monthLabel(month)}</b>
          <span className="muted">Add staff in Attendance → Staff list and salaries.</span>
        </div>
      ) : (
        <>
          <div className="note">
            Tap a box once for ✓ present, twice for ½ half day, three times for ✗ absent, and once more to clear
            it. It saves straight away.
            {later.length
              ? ` ${later.map(e => e.name).join(', ')}: counting starts ${shortDay(
                  later[0].start_on
                )}, so marks before that don't count towards salary.`
              : ''}
          </div>
          <div className="card regwrap">
            <table className="reg">
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  {cols.map(e => (
                    <th scope="col" key={e.id}>
                      {e.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {days.map(d => {
                  const hol = holidayOf(d, holidays)
                  const head = (
                    <th scope="row">
                      <b>{Number(d.slice(8))}</b>
                      <small>{weekday(d)}</small>
                    </th>
                  )
                  if (hol) {
                    return (
                      <tr key={d} className={'off' + (d === today ? ' today' : '')}>
                        {head}
                        <td colSpan={cols.length}>{hol}</td>
                      </tr>
                    )
                  }
                  const future = d > today
                  return (
                    <tr key={d} className={d === today ? 'today' : future ? 'fut' : undefined}>
                      {head}
                      {cols.map(e => {
                        const m = marksOf(e.id).get(d)
                        const left = !!e.left_on && d > e.left_on
                        return (
                          <td key={e.id}>
                            <button
                              className={'rc ' + (m ?? 'none') + (d < e.start_on ? ' early' : '')}
                              disabled={future || left}
                              aria-label={`${e.name}, ${shortDay(d)}: ${m ? LABEL[m] : left ? 'had left' : 'not marked'}`}
                              onClick={() => tap(e, d)}
                            >
                              {m ? SIGN[m] : left ? '–' : ''}
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                {(
                  [
                    ['Present', 'present'],
                    ['Half day', 'half'],
                    ['Absent', 'absent'],
                    ['Not marked', 'unmarked']
                  ] as const
                ).map(([label, key]) => (
                  <tr key={key}>
                    <th scope="row">{label}</th>
                    {cols.map(e => (
                      <td key={e.id}>{countDays(e, days, marksOf(e.id), holidays, today)[key]}</td>
                    ))}
                  </tr>
                ))}
              </tfoot>
            </table>
          </div>
          <button className="btn" onClick={exportSheet}>
            <Icon name="download" />
            Excel for {monthLabel(month)}
          </button>
        </>
      )}
    </>
  )
}
