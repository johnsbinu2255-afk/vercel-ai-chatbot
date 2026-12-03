# Cafe CRM (Peruva)

Run: `pip install -r requirements.txt && cp .env.example .env` (edit it) then `python app.py` -> http://localhost:5000

WhatsApp go-live checklist (official Cloud API):
1. developers.facebook.com -> create app -> add WhatsApp -> create/verify a Business account (WABA).
2. Add the cafe number (it must NOT be active on the normal WhatsApp app). Copy Phone Number ID + a permanent System User access token into `.env`.
3. In WhatsApp Manager create a MARKETING template (e.g. `weekly_offer`, body: "Hi {{1}}, ...") and wait for approval.
4. Webhook: set callback URL `https://<your-host>/webhook` and the same verify token as WA_VERIFY_TOKEN; subscribe to `messages`.
5. In the CRM: Send campaign -> template name -> send. Only opted-in contacts, max one per 14 days.

Contacts start as NOT opted in. Opt-in via the `wa.me/<number>?text=START` link/QR, or tick manually for real customers.
