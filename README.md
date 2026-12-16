# Car Shop

Stock, billing and reports for a car accessory shop, built with Next.js and Supabase. It works on phones and computers and can be added to the home screen like an app.

## What it does

- **Sell:** search or scan product codes, add fitting charges and serial numbers, take cash, UPI, card or udhaar (with part payment), send the bill on WhatsApp or print it.
- **Stock:** bulk add new products (or paste them from Excel), add delivered quantities for many products at once, count stock, and see every stock change.
- **Customers:** cars, purchase history and warranty months left; an udhaar book with WhatsApp reminders.
- **Fitting jobs and quotations:** track cars in the shop and turn jobs or quotations into bills.
- **Owner only:** buying prices, profit, suppliers and purchases, expenses and daily cash closing, reports for day / week / month / quarter / year (Indian financial year) with profit per product, and a night summary to send on WhatsApp.
- **Backup:** download all bills and the stock list as Excel (CSV) files.
- **WhatsApp CRM:** one shared WhatsApp Business number for the whole team. Customer messages arrive in **Chats**; staff reply from the app, add team-only notes, use quick replies and approved templates, and take or hand over chats. Chats link to saved customers automatically by phone number.
- **Staff activity (owner only):** who replied to which customer and how fast, chats waiting on each person, bills and udhaar collected per person, when each person last opened the app, and a diary of every important action (bills, cancelled bills, stock changes, price changes, customers, udhaar, jobs, quotations, WhatsApp messages). Nobody can edit or delete this diary from the app.

There is no GST in bills.

## Owner and staff

Everyone signs in with an email and password.

- The first person to open a new shop taps **Set up my shop** and becomes the owner.
- The owner adds staff emails in **More → Settings → Staff**. Staff then create an account with that same email.
- Staff can sell, add stock and manage customers, jobs and quotations. Buying prices, profit, suppliers, expenses and reports are protected by row level security in the database, so staff can't read them even through the API.
- Staff activity is owner only in the same way. Staff see a note in Settings that their work in the app is recorded with their name.

## Setup

1. Create a Supabase project and run the SQL in `supabase/migrations/` in order (in the dashboard's SQL Editor, or with `supabase db push`). `20261006000000_shop.sql` creates the shop; `20261007000000_staff_access.sql` and `20261214000000_stock_count_and_keep_awake.sql` add staff access switches, stock counts and the daily keep-awake call; `20261216000000_whatsapp_crm.sql` adds WhatsApp chats and staff activity.
2. In Supabase **Authentication → Sign In / Providers → Email**, keep email sign-in on. Turn **Confirm email** off if staff should be able to sign in right away.
3. Copy `.env.example` to `.env` (or set these in Vercel) and fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from **Project Settings → API**.
4. Install and run:

```bash
pnpm install
pnpm dev
```

The app runs at [localhost:3000](http://localhost:3000/).

## WhatsApp CRM

### How it works

The app uses Meta's official **WhatsApp Cloud API**, not "WhatsApp Web" automation, which breaks WhatsApp's terms and can get the number banned.

```
Customer's WhatsApp ──► Meta ──► /api/whatsapp/webhook ──► Supabase ──► Chats screen
Staff taps Send ──► /api/whatsapp/send (checks who is signed in) ──► Meta ──► Customer
                                    └──► saved with the staff member's email ──► Staff activity
```

- **One number, many staff.** Everyone answers from the app, so every reply is saved with who sent it. That is what makes monitoring possible; replies sent from someone's own phone can't be tracked.
- **The 24-hour rule.** For 24 hours after a customer's last message you can reply with anything. After that, WhatsApp only allows **templates**: messages you write in advance and Meta approves. The chat screen shows how long the window has left and switches to templates when it closes.
- **Cost.** Meta charges for template messages (prices depend on the country and the template category). Replies inside the 24-hour window are free. Check Meta's current WhatsApp pricing page.
- **Security.** The access token and the Supabase service key stay on the server. Webhook calls are accepted only with Meta's signature (made with your app secret). Only the server can record messages, so staff can't fake or change them, and the activity diary has no edit or delete.

### Your number

A number connected to the Cloud API is normally used only through the API. Meta's **coexistence** onboarding lets you keep using the WhatsApp Business app on your phone with the same number, but it isn't offered in every country or through every setup flow, and messages sent from the phone app aren't saved with a staff name. Using a separate number for the shop team is simplest.

### Setup (about an hour, plus Meta's business verification)

1. **Database:** run `supabase/migrations/20261216000000_whatsapp_crm.sql` (see Setup above).
2. **Meta app:** in a Meta Business portfolio, go to [developers.facebook.com](https://developers.facebook.com/) → *Create app* → type *Business*, then add the **WhatsApp** product. Under *WhatsApp → API Setup*, add and verify your business phone number. Copy the **Phone number ID** and the **WhatsApp Business Account ID**.
3. **Permanent token:** in *Meta Business Settings → Users → System users*, add a system user, give it your app and your WhatsApp account, and generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`. (The temporary token on the API Setup page expires after a day.)
4. **App secret:** *App settings → Basic → App secret*.
5. **Environment variables** (Vercel → Project → Settings → Environment Variables), then redeploy. See `.env.example`:
   `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (a password you make up).
6. **Webhook:** in the app dashboard, *WhatsApp → Configuration → Webhook → Edit*. The callback URL is `https://YOUR-SITE/api/whatsapp/webhook` (the owner can copy it from **More → Settings → WhatsApp Business**). The verify token is your `WHATSAPP_VERIFY_TOKEN`. Then subscribe to the **messages** field.
7. **Templates:** create them in *WhatsApp Manager → Message templates* (for example "Your {{1}} is ready for pickup"). Approved templates appear in the chat screen. This app sends templates whose blanks are all in the message body; templates with a photo or document header are left out.
8. **Check:** open **More → Settings** as the owner. It should say *Connected* with your number. Send a WhatsApp message to the business number: it appears in **Chats**.

### Not included yet

- Sending photos or documents from the app (customers' photos, voice notes and documents are received and shown).
- Read receipts to the customer (blue ticks) when staff open a chat.
- Chats with customers who contact the business by WhatsApp username instead of a phone number are skipped.
