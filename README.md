# Car Shop

Stock, billing and reports for a car accessory shop, built with Next.js and Supabase. It works on phones and computers and can be added to the home screen like an app.

## What it does

- **Sell:** search or scan product codes, add fitting charges and serial numbers, take cash, UPI, card or udhaar (with part payment), send the bill on WhatsApp or print it.
- **Stock:** bulk add new products (or paste them from Excel), add delivered quantities for many products at once, count stock, and see every stock change.
- **Customers:** cars, purchase history and warranty months left; an udhaar book with WhatsApp reminders.
- **Fitting jobs and quotations:** track cars in the shop and turn jobs or quotations into bills.
- **Owner only:** buying prices, profit, suppliers and purchases, expenses and daily cash closing, reports for day / week / month / quarter / year (Indian financial year) with profit per product, and a night summary to send on WhatsApp.
- **Backup:** download all bills and the stock list as Excel (CSV) files.
- **Staff activity (owner only):** bills, sales and udhaar collected per person, when each person last opened the app, and a diary of every important action (bills, cancelled bills, stock changes, price changes, customers, udhaar, jobs, quotations). Nobody can edit or delete this diary from the app.

There is no GST in bills.

## Owner and staff

Everyone signs in with an email and password.

- The first person to open a new shop taps **Set up my shop** and becomes the owner.
- The owner adds staff emails in **More → Settings → Staff**. Staff then create an account with that same email.
- Staff can sell, add stock and manage customers, jobs and quotations. Buying prices, profit, suppliers, expenses and reports are protected by row level security in the database, so staff can't read them even through the API.
- Staff activity is owner only in the same way. Staff see a note in Settings that their work in the app is recorded with their name.

## Setup

1. Create a Supabase project and run the SQL in `supabase/migrations/` in order (in the dashboard's SQL Editor, or with `supabase db push`). `20261006000000_shop.sql` creates the shop; `20261007000000_staff_access.sql` and `20261214000000_stock_count_and_keep_awake.sql` add staff access switches, stock counts and the daily keep-awake call; `20261216000000_whatsapp_crm.sql` adds staff activity. (That file also creates tables for WhatsApp chats; the app no longer has a Chats screen, so they are not used.)
2. In Supabase **Authentication → Sign In / Providers → Email**, keep email sign-in on. Turn **Confirm email** off if staff should be able to sign in right away.
3. Copy `.env.example` to `.env` (or set these in Vercel) and fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from **Project Settings → API**.
4. Install and run:

```bash
pnpm install
pnpm dev
```

The app runs at [localhost:3000](http://localhost:3000/).
