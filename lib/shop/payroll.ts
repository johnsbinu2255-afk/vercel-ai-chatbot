import { supabase } from '@/lib/shop/api'
import { parseDay, todayKey } from '@/lib/shop/salary'
import type { AttendanceMark, Employee, Expense, Holiday, Mark, PayMode, SalaryRate } from '@/lib/shop/types'

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data
}

const toNum = (v: unknown) => Number(v) || 0

/** Every row of a query, page by page (the API returns at most 1000 rows per call). */
async function everyRow<T>(page: (from: number, to: number) => PromiseLike<any>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const rows = (check(await page(from, from + 999)) as T[] | null) ?? []
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}

// ---------------------------------------------------------------------------
// Staff list and salaries
// ---------------------------------------------------------------------------

export async function loadEmployees(): Promise<Employee[]> {
  return check(await supabase().from('shop_employees').select('*').order('name')) as Employee[]
}

/** Salary history (owner only; empty for staff). */
export async function loadRates(): Promise<SalaryRate[]> {
  const rows = check(await supabase().from('shop_salaries').select('*')) as any[]
  return rows.map(r => ({ ...r, amount: toNum(r.amount) }))
}

/** Add or edit a person. A salary, when given, applies from salary_from ("2027-01-01"). */
export async function saveEmployee(p: {
  id?: string
  name: string
  phone: string
  start_on: string
  left_on: string | null
  salary?: number
  salary_from?: string
}): Promise<string> {
  return check(await supabase().rpc('shop_save_employee', { p })) as string
}

// ---------------------------------------------------------------------------
// Attendance and holidays
// ---------------------------------------------------------------------------

/** Marks between two days (inclusive). onlyAbsences: just absent and half days. */
export async function loadMarks(from: string, to: string, onlyAbsences = false): Promise<AttendanceMark[]> {
  return everyRow<AttendanceMark>((a, b) => {
    let q = supabase().from('shop_attendance').select('*').gte('day', from).lte('day', to)
    if (onlyAbsences) q = q.in('status', ['absent', 'half'])
    return q.order('day').order('employee_id').range(a, b)
  })
}

/** Mark a day for one or more people. A null status clears the mark. */
export async function markAttendance(day: string, marks: { employee_id: string; status: Mark | null }[]) {
  check(await supabase().rpc('shop_mark_attendance', { p_day: day, p_marks: marks }))
}

export async function loadHolidays(from: string, to: string): Promise<Holiday[]> {
  return check(
    await supabase().from('shop_holidays').select('*').gte('day', from).lte('day', to).order('day')
  ) as Holiday[]
}

export async function addHoliday(day: string, name: string) {
  check(await supabase().from('shop_holidays').upsert({ day, name: name.trim() || 'Holiday' }))
}

export async function removeHoliday(day: string) {
  check(await supabase().from('shop_holidays').delete().eq('day', day))
}

// ---------------------------------------------------------------------------
// Advances and salary payments (saved as Salary expenses linked to the person)
// ---------------------------------------------------------------------------

/** Every advance and salary payment. Staff with the Salary advance switch see advances only. */
export async function loadSalaryMoves(): Promise<Expense[]> {
  const rows = await everyRow<any>((a, b) =>
    supabase()
      .from('shop_expenses')
      .select('*')
      .not('employee_id', 'is', null)
      .order('created_at')
      .order('id')
      .range(a, b)
  )
  return rows.map(e => ({ ...e, amount: toNum(e.amount) }))
}

/** Saved now for today; at midday for an earlier day, so it lands on that day's closing. */
function when(day: string): { created_at?: string } {
  if (day >= todayKey()) return {}
  const d = parseDay(day)
  d.setHours(12)
  return { created_at: d.toISOString() }
}

export async function giveAdvance(a: { employee_id: string; amount: number; mode: PayMode; note: string; day: string }) {
  check(
    await supabase()
      .from('shop_expenses')
      .insert({
        category: 'Salary',
        employee_id: a.employee_id,
        salary_kind: 'advance',
        amount: a.amount,
        mode: a.mode,
        note: a.note.trim(),
        ...when(a.day)
      })
  )
}

export async function paySalary(p: {
  employee_id: string
  month: string
  amount: number
  mode: PayMode
  note: string
  day: string
}) {
  check(
    await supabase()
      .from('shop_expenses')
      .insert({
        category: 'Salary',
        employee_id: p.employee_id,
        salary_kind: 'salary',
        salary_month: p.month,
        amount: p.amount,
        mode: p.mode,
        note: p.note.trim(),
        ...when(p.day)
      })
  )
}

/** Owner only. */
export async function deleteSalaryMove(id: string) {
  check(await supabase().from('shop_expenses').delete().eq('id', id))
}
