const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, "Cache-Control": "no-store" }
  });
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function text(value, max = 5000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function verifyTurnstile(token, secret, ip) {
  if (!secret) return true; // Keep local preview usable; configure the secret in production.
  if (!token) return false;
  const params = new URLSearchParams({ secret, response: token });
  if (ip && ip !== "unknown") params.set("remoteip", ip);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString()
  });
  if (!response.ok) return false;
  const result = await response.json();
  return result.success === true;
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ success: false, error: "Inquiry storage is not configured." }, 503);
  if (!env.IP_HASH_SALT || !env.TURNSTILE_SECRET_KEY) return json({ success: false, error: "Contact API security configuration is incomplete." }, 503);

  const origin = request.headers.get("Origin");
  if (origin) {
    try {
      const originUrl = new URL(origin);
      const requestUrl = new URL(request.url);
      if (originUrl.host !== requestUrl.host || originUrl.protocol !== requestUrl.protocol) {
        return json({ success: false, error: "Cross-origin requests are not allowed." }, 403);
      }
    } catch {
      return json({ success: false, error: "Invalid request origin." }, 403);
    }
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return json({ success: false, error: "Content-Type must be application/json." }, 415);
  }

  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return json({ success: false, error: "Invalid request body." }, 400);
  }
  if (new TextEncoder().encode(rawBody).byteLength > 12000) {
    return json({ success: false, error: "Request is too large." }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json({ success: false, error: "Invalid request body." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ success: false, error: "Invalid request data." }, 400);
  }

  // Honeypot: silently accept bot submissions without storing or notifying.
  if (text(body.fax_number_check, 200)) return json({ success: true });

  const name = text(body.name, 120);
  const email = text(body.email, 254).toLowerCase();
  const message = text(body.message, 5000);
  const company = text(body.company, 200);
  const whatsapp = text(body.whatsapp, 80);
  const product = text(body.product, 120);
  const size = text(body.size, 80);
  const packing = text(body.packing, 120);
  const quantity = text(body.quantity, 120);
  const destination = text(body.destination, 160);
  const incoterm = text(body.incoterm, 80);
  const pageUrl = text(body.page_url, 1000);
  const formType = body.form_type === "price_quote" ? "price_quote" : "contact";

  if (name.length < 2) return json({ success: false, error: "Please enter your name (at least 2 characters)." }, 400);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ success: false, error: "Please enter a valid email address." }, 400);
  }
  if (message.length > 5000) return json({ success: false, error: "Message must be 5,000 characters or fewer." }, 400);

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const token = text(body["cf-turnstile-response"], 2048);
  const verified = await verifyTurnstile(token, env.TURNSTILE_SECRET_KEY, ip);
  if (!verified) return json({ success: false, error: "Security check failed. Please complete the verification and try again." }, 403);

  const ipHash = await sha256(ip + env.IP_HASH_SALT);
  let recent;
  try {
    recent = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM inquiries WHERE ip_hash = ? AND created_at >= datetime('now', '-10 minutes')"
    ).bind(ipHash).first();
  } catch (error) {
    console.error("Inquiry rate-limit query failed:", error);
    return json({ success: false, error: "Inquiry service is temporarily unavailable." }, 503);
  }
  if ((recent?.total || 0) >= 5) {
    return json({ success: false, error: "Too many inquiries. Please try again later." }, 429);
  }

  const userAgent = (request.headers.get("User-Agent") || "").slice(0, 500);
  const inquiryId = crypto.randomUUID();
  const detailLines = [
    "Form type: " + formType,
    company ? "Company: " + company : "",
    whatsapp ? "WhatsApp / Phone: " + whatsapp : "",
    product ? "Product / Variety: " + product : "",
    size ? "Size: " + size : "",
    packing ? "Packing: " + packing : "",
    quantity ? "Quantity: " + quantity : "",
    destination ? "Destination: " + destination : "",
    incoterm ? "Incoterm: " + incoterm : "",
    message ? "Message / Requirements:\n" + message : ""
  ].filter(Boolean);
  const storedMessage = detailLines.join("\n").slice(0, 5000);

  // The existing inquiries table uses INTEGER PRIMARY KEY AUTOINCREMENT.
  // Omit id so SQLite generates it; this preserves compatibility with the live schema.
  let insertResult;
  try {
    insertResult = await env.DB.prepare(
      "INSERT INTO inquiries (name, email, message, page_url, ip_hash, user_agent, status, email_status) VALUES (?, ?, ?, ?, ?, ?, 'new', 'pending')"
    ).bind(name, email, storedMessage || null, pageUrl || null, ipHash, userAgent).run();
  } catch (error) {
    console.error("Inquiry insert failed:", error);
    return json({ success: false, error: "We could not save your inquiry. Please try again later." }, 503);
  }

  const dbId = insertResult?.meta?.last_row_id;
  let notificationSent = false;
  if (env.RESEND_API_KEY && env.NOTIFY_EMAIL && env.FROM_EMAIL) {
    try {
      const emailResponse = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + env.RESEND_API_KEY,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: env.FROM_EMAIL,
          to: [env.NOTIFY_EMAIL],
          reply_to: email,
          subject: "New ExCrop " + (formType === "price_quote" ? "garlic quote request" : "website inquiry") + " from " + name,
          text: [
            "A new inquiry was submitted on excrop.com.",
            "",
            "Name: " + name,
            "Email: " + email,
            ...detailLines,
            "",
            "Page: " + pageUrl,
            "Inquiry reference: " + String(dbId || inquiryId)
          ].join("\n")
        })
      });
      notificationSent = emailResponse.ok;
      if (!emailResponse.ok) console.error("Resend notification failed:", emailResponse.status, await emailResponse.text());
    } catch (error) {
      console.error("Email notification error:", error);
    }
    if (dbId !== undefined && dbId !== null) {
      try {
        await env.DB.prepare("UPDATE inquiries SET email_status = ? WHERE id = ?")
          .bind(notificationSent ? "sent" : "failed", dbId).run();
      } catch (error) {
        console.error("Could not update email status:", error);
      }
    }
  }

  return json({ success: true, inquiryId: String(dbId || inquiryId), notificationSent });
}

export async function onRequest(context) {
  if (context.request.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { "Allow": "POST", "Cache-Control": "no-store" }
    });
  }
  return onRequestPost(context);
}
