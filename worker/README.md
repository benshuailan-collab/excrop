# excrop-form Worker (live backend for /api/contact)

The Worker route `excrop.com/api/*` takes priority over Pages Functions, so this
Worker is the live inquiry backend. Deploy with:

    wrangler secret put RESEND_API_KEY
    wrangler secret put IP_HASH_SALT
    wrangler secret put TURNSTILE_SECRET_KEY   # optional; enables backend Turnstile check
    wrangler deploy --config wrangler.example.jsonc

vars (NOTIFY_EMAIL, FROM_EMAIL) and the D1 database_id are set in the real
wrangler.jsonc locally, or via `wrangler deploy --var NOTIFY_EMAIL:... FROM_EMAIL:...`.

Never delete the `excrop.com/api/*` route: the D1 binding lives on this Worker.
