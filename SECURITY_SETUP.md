# ExCrop contact-form security setup

This branch adds server-side Cloudflare Turnstile verification to both public inquiry forms and enforces the request-body limit while streaming the request.

## 1. Create a Turnstile widget

1. In Cloudflare Dashboard, open **Turnstile** and create a widget for the ExCrop website.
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

Never put the secret key in HTML, JavaScript, GitHub, or another public file.

## 3. Configure Cloudflare Pages

In the ExCrop Pages project, open **Settings → Variables and Secrets** and configure these values for every deployment environment you use:

| Name | Type | Value |
|---|---|---|
| `TURNSTILE_SECRET_KEY` | Secret | Turnstile secret key |
| `TURNSTILE_ALLOWED_HOSTNAME` | Variable | `excrop.com` |
| `IP_HASH_SALT` | Secret | Existing long random salt |
| `RESEND_API_KEY` | Secret | Existing Resend API key |
| `NOTIFY_EMAIL` | Variable | Existing notification recipient |
| `FROM_EMAIL` | Variable | Existing verified sender address |

Keep the existing D1 binding named `DB` attached to the Pages Functions runtime. Do not replace or expose existing secrets.

If the website is intentionally served on `www.excrop.com` without redirecting to the apex domain, set the allowed hostname to the hostname actually used. The hostname check is optional, but recommended.

Redeploy Pages after changing variables or secrets.

## 4. Deploy and test

Test both forms on the deployed website:

- Submit a valid contact inquiry; it should be saved in D1 and trigger the configured email notification.
- Submit a valid garlic quote request; it should use the same API.
- Submit without completing Turnstile; the API should return HTTP 403.
- Send an oversized JSON body; the API should return HTTP 413.
- Submit a non-empty honeypot field; the API should silently accept it without storing an inquiry.
- Submit six inquiries from the same IP within ten minutes; the existing rate limit should reject the sixth with HTTP 429.

Check Pages Function logs and D1 records after testing. Use a test email address and remove test inquiries when finished.

## 5. D1 inquiry ID compatibility fix

The existing migration defines `inquiries.id` as `INTEGER PRIMARY KEY AUTOINCREMENT`. The API previously attempted to insert a UUID string into that integer primary key. This branch now lets SQLite generate the integer ID and uses D1's `meta.last_row_id` as the inquiry reference in the notification.

No database migration is required for this ID correction.

## Important

Turnstile will reject form submissions until the site key has been added to both HTML files and `TURNSTILE_SECRET_KEY` has been configured in Cloudflare. Do not merge or deploy this branch before completing both configuration steps.
