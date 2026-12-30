import type { Employee, Expense, Mark, SalaryRate } from '@/lib/shop/types'

// Days are "YYYY-MM-DD" and months "YYYY-MM-01", in the phone's time zone.
// Keys compare correctly as plain strings ("2026-12-30" < "2027-01-01").

const pad = (n: number) => String(n).padStart(2, '0')

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function todayKey(): string {
  return dayKey(new Date())
}

/** Midnight at the start of a day key. */
export function parseDay(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(key: string, n: number): string {
  const d = parseDay(key)
  d.setDate(d.getDate() + n)
  return dayKey(d)
}

export function monthOf(key: string): string {
  return key.slice(0, 7) + '-01'
}

export function addMonths(month: string, n: number): string {
  const d = parseDay(month)
  return dayKey(new Date(d.getFullYear(), d.getMonth() + n, 1))
}

export function daysInMonth(month: string): number {
  const d = parseDay(month)
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}

export function lastDay(month: string): string {
  return month.slice(0, 8) + pad(daysInMonth(month))
}

/** Every day of the month. */
export function monthDays(month: string): string[] {
  const out: string[] = []
  for (let i = 1, n = daysInMonth(month); i <= n; i++) out.push(month.slice(0, 8) + pad(i))
  return out
}

export const isSunday = (key: string) => parseDay(key).getDay() === 0

/** "December 2026" */
export const monthLabel = (month: string) =>
  parseDay(month).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })

/** "Dec 2026" */
export const shortMonth = (month: string) =>
  parseDay(month).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })

/** "1 Jan 2027" */
export const shortDay = (key: string) =>
  parseDay(key).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

/** "Wed, 30 Dec 2026" */
export const dayLabel = (key: string) =>
  parseDay(key).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** The day a saved time falls on, in the phone's time zone. */
export const dayOfTime = (iso: string) => dayKey(new Date(iso))

/** "Sunday", the festival's name, or null on a working day. */
export function holidayOf(key: string, holidays: Map<string, string>): string | null {
  return holidays.get(key) ?? (isSunday(key) ? 'Sunday' : null)
}

/** Days from the start to the leaving day count towards salary and attendance. */
export function counted(e: Employee, key: string) {
  return key >= e.start_on && (!e.left_on || key <= e.left_on)
}

/** Still on the staff list on this day: hasn't left yet. */
export function onStaff(e: Employee, key: string) {
  return !e.left_on || key <= e.left_on
}

export interface AttendanceCount {
  /** Working days so far: not Sundays or holidays, not in the future, within the person's dates. */
  workdays: number
  present: number
  half: number
  absent: number
  unmarked: number
  /** Sundays and holidays the person worked; a half day counts ½. */
  holidayWork: number
}

/** Attendance totals for one person over some days (a month, a year). */
export function countDays(
  e: Employee,
  days: string[],
  marks: Map<string, Mark>,
  holidays: Map<string, string>,
  today: string
): AttendanceCount {
  const c: AttendanceCount = { workdays: 0, present: 0, half: 0, absent: 0, unmarked: 0, holidayWork: 0 }
  for (const d of days) {
    if (d > today || !counted(e, d)) continue
    const m = marks.get(d)
    if (holidayOf(d, holidays)) {
      if (m === 'present') c.holidayWork += 1
      else if (m === 'half') c.holidayWork += 0.5
      continue
    }
    c.workdays++
    if (m === 'present') c.present++
    else if (m === 'half') c.half++
    else if (m === 'absent') c.absent++
    else c.unmarked++
  }
  return c
}

/** The monthly salary in force in a month: the latest change on or before it, else the first one. */
export function rateFor(rates: SalaryRate[], month: string): number {
  let best: SalaryRate | null = null
  let first: SalaryRate | null = null
  for (const r of rates) {
    if (!first || r.from_month < first.from_month) first = r
    if (r.from_month <= month && (!best || r.from_month > best.from_month)) best = r
  }
  return (best ?? first)?.amount ?? 0
}

export interface MonthPay {
  month: string
  /** Monthly salary in force this month. */
  rate: number
  /** Days counted when the person started or left during the month; null for a full month. */
  partDays: number | null
  /** Salary for the days counted this month. */
  earned: number
  /** Absences on working days; a half day counts ½. */
  absentDays: number
  /** Pay cut for absences: one day's pay is the monthly salary ÷ 30. 0 when cuts are off. */
  cut: number
  /** Brought from last month: above 0 is still owed to them, below 0 means they took extra. */
  carry: number
  advances: Expense[]
  advanceTotal: number
  payments: Expense[]
  paidTotal: number
  /** Left to pay after this month. Below 0: they have taken more than they earned. */
  balance: number
}

const round2 = (n: number) => Math.round(n * 100) / 100
const total = (list: Expense[]) => round2(list.reduce((t, e) => t + e.amount, 0))

/**
 * Month by month from the person's start up to `until`: salary earned, cut for absences,
 * advances and salary paid, and the balance carried to the next month.
 * Advances belong to the month they were given, salary payments to the month they settle.
 * Anything dated before the start month counts in the start month, so nothing is lost.
 */
export function salaryLedger(o: {
  employee: Employee
  rates: SalaryRate[]
  marks: Map<string, Mark>
  holidays: Map<string, string>
  moves: Expense[]
  cutAbsent: boolean
  until: string
  today: string
}): MonthPay[] {
  const first = monthOf(o.employee.start_on)
  const byMonth = new Map<string, { advances: Expense[]; payments: Expense[] }>()
  for (const e of o.moves) {
    const own = e.salary_kind === 'salary' && e.salary_month ? e.salary_month : monthOf(dayOfTime(e.created_at))
    const m = own < first ? first : own
    const b = byMonth.get(m) ?? { advances: [], payments: [] }
    ;(e.salary_kind === 'salary' ? b.payments : b.advances).push(e)
    byMonth.set(m, b)
  }

  const out: MonthPay[] = []
  let carry = 0
  for (let m = first; m <= o.until; m = addMonths(m, 1)) {
    const rate = rateFor(o.rates, m)
    const days = monthDays(m)
    const inMonth = days.filter(d => counted(o.employee, d))
    const full = inMonth.length === days.length
    const earned = Math.round(full ? rate : (rate * inMonth.length) / days.length)

    let absentDays = 0
    for (const d of inMonth) {
      if (d > o.today || holidayOf(d, o.holidays)) continue
      const mark = o.marks.get(d)
      if (mark === 'absent') absentDays += 1
      else if (mark === 'half') absentDays += 0.5
    }
    const cut = o.cutAbsent ? Math.min(earned, Math.round((absentDays * rate) / 30)) : 0

    const b = byMonth.get(m) ?? { advances: [], payments: [] }
    const advanceTotal = total(b.advances)
    const paidTotal = total(b.payments)
    const balance = round2(carry + earned - cut - advanceTotal - paidTotal)
    out.push({
      month: m,
      rate,
      partDays: full ? null : inMonth.length,
      earned,
      absentDays,
      cut,
      carry,
      advances: b.advances,
      advanceTotal,
      payments: b.payments,
      paidTotal,
      balance
    })
    carry = balance
  }
  return out
}
