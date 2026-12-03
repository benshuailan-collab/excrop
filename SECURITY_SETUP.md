# ExCrop contact-form security setup

This change adds server-side Cloudflare Turnstile verification to both public inquiry forms and enforces the request-body limit while streaming the request.

## 1. Create a Turnstile widget

1. In the Cloudflare dashboard, open **Turnstile** and create a widget for the ExCrop website.
2. Add the hostnames `excrop.com` and `www.excrop.com` (and any preview hostname you intentionally use).
3. Choose the managed widget mode.
4. Copy the **site key** and **secret key**.

The site key is public. The secret key must remain server-side.

## 2. Configure the website

In both `contact.html` and `garlic-price.html`, replace:

```text
REPLACE_WITH_CLOUDFLARE_TURNSTILE_SITE_KEY
```

with the Turnstile **site key**.

Do not put the secret key in HTML, JavaScript, GitHub, or any other public file.

## 3. Configure Cloudflare Pages

In the ExCrop Pages project, open **Settings → Variables and Secrets** and configure the following for each environment that you deploy:

| Name | Type | Value |
|---|---|---|
| `TURNSTILE_SECRET_KEY` | Secret | Turnstile secret key |
| `TURNSTILE_ALLOWED_HOSTNAME` | Variable | `excrop.com` |
| `IP_HASH_SALT` | Secret | Existing long random salt |
| `RESEND_API_KEY` | Secret | Existing Resend API key |
| `NOTIFY_EMAIL` | Variable | Existing notification recipient |
| `FROM_EMAIL` | Variable | Existing verified sender address |

Keep the existing D1 binding named `DB` attached to the Pages Functions runtime. Do not replace or expose existing secrets.

If the site is intentionally served on `www.excrop.com` without redirecting to the apex domain, set the allowed hostname to the hostname that the site actually uses. The hostname check is optional, but recommended.

After changing variables or secrets, redeploy the Pages project so the Functions runtime receives them.

## 4. Deploy and test

Test both forms on the deployed site:

- Submit a valid contact inquiry; it should be saved in D1 and trigger the configured email notification.
- Submit a valid garlic quote request; it should follow the same API path.
- Try submitting without completing Turnstile; the API should return HTTP 403.
- Try sending an oversized JSON body; the API should return HTTP 413.
- Submit the honeypot field with a value; the API should silently accept it without storing an inquiry.
- Submit six inquiries from the same IP within ten minutes; the existing rate limit should reject the sixth with HTTP 429.

Check the Pages Function logs and D1 records after testing. Use a test email address and remove test inquiries from the database when finished.

## 5. D1 inquiry ID compatibility fix

The existing migration defines `inquiries.id` as `INTEGER PRIMARY KEY AUTOINCREMENT`. The API previously attempted to insert a UUID string into that integer primary key. This branch changes the insert to let SQLite generate the integer ID and uses D1's `meta.last_row_id` as the inquiry reference in the notification.

No database migration is required for this ID correction.

## Important

The Turnstile integration will reject submissions until the site key has been placed in both HTML files and `TURNSTILE_SECRET_KEY` has been configured in Cloudflare. Do not merge/deploy this branch before completing those two configuration steps.
