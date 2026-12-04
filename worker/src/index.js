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
  if (!secret) return true; // Secret not configured yet: keep form usable; backend check auto-enables once configured.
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

function htmlResponse(title, message, status = 200) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - ExCrop</title>
  <style>
    body { font-family: Inter, Arial, sans-serif; background: #faf8f5; color: #333; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .box { background: #fff; border-radius: 12px; padding: 40px; max-width: 480px; box-shadow: 0 10px 30px rgba(0,0,0,0.08); text-align: center; }
    .box h1 { color: #3a6B35; margin-bottom: 16px; font-size: 1.75rem; }
    .box p { color: #666; line-height: 1.6; margin-bottom: 24px; }
    .box a { display: inline-block; background: #3a6B35; color: #fff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: 600; }
    .box a:hover { background: #2d5329; }
  </style>
</head>
<body>
  <div class="box">
    <h1>${title}</h1>
    <p>${message}</p>
    <a href="https://excrop.com/contact.html">Back to Contact Page</a>
  </div>
</body>
</html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function escapeHtml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "https://excrop.com",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type"
        }
      });
    }
    if (request.method !== "POST") {
      const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
      if (wantsHtml) return htmlResponse("405 - Method Not Allowed", "Please submit the contact form on our website.");
      return json({ success: false, error: "Method not allowed" }, 405);
    }

    try {
      if (!env.DB) return json({ success: false, error: "Inquiry storage is not configured." }, 503);

      // Same-origin enforcement (matches the audited repository logic)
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

      const contentType = request.headers.get("Content-Type") || "";
      const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
      let body;
      if (contentType.toLowerCase().includes("application/json")) {
        let rawBody;
        try { rawBody = await request.text(); } catch { return json({ success: false, error: "Invalid request body." }, 400); }
        if (new TextEncoder().encode(rawBody).byteLength > 12000) {
          return json({ success: false, error: "Request is too large." }, 413);
        }
        try { body = JSON.parse(rawBody); } catch { return json({ success: false, error: "Invalid request body." }, 400); }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return json({ success: false, error: "Invalid request data." }, 400);
        }
      } else if (contentType.toLowerCase().includes("form")) {
        const formData = await request.formData();
        if (formData) body = Object.fromEntries(formData.entries());
      }
      if (!body || typeof body !== "object") {
        return json({ success: false, error: "Content-Type must be application/json." }, 415);
      }

      // Honeypot: silently accept bot submissions without storing or notifying.
      if (text(body.fax_number_check, 200)) {
        if (wantsHtml) return htmlResponse("Thank You!", "We have received your inquiry and will reply within 24 hours.");
        return json({ success: true });
      }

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
      if (!verified) {
        const msg = "Security check failed. Please complete the verification and try again.";
        if (wantsHtml) return htmlResponse("Submission Failed", msg, 403);
        return json({ success: false, error: msg }, 403);
      }

      // Rate limiting: 5 inquiries per IP hash per 10 minutes (requires IP_HASH_SALT)
      let ipHash = null;
      if (env.IP_HASH_SALT) {
        ipHash = await sha256(ip + env.IP_HASH_SALT);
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
          const msg = "Too many inquiries. Please try again later.";
          if (wantsHtml) return htmlResponse("Submission Failed", msg, 429);
          return json({ success: false, error: msg }, 429);
        }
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

      // Live schema: inquiries(id TEXT PRIMARY KEY, name, email, message NOT NULL, page_url, ip_hash, user_agent, spam_score, status, email_status, created_at)
      let insertOk = false;
      try {
        await env.DB.prepare(
          "INSERT INTO inquiries (id, name, email, message, page_url, ip_hash, user_agent, spam_score, status, email_status) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'new', 'pending')"
        ).bind(inquiryId, name, email, storedMessage, pageUrl || null, ipHash, userAgent).run();
        insertOk = true;
      } catch (error) {
        console.error("Inquiry insert failed:", error);
        // Legacy behaviour fallback: still try to notify by email so no lead is lost.
      }

      let notificationSent = false;
      if (env.RESEND_API_KEY && env.NOTIFY_EMAIL) {
        try {
          const emailResponse = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.RESEND_API_KEY,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              from: env.FROM_EMAIL || "ExCrop <contact@excrop.com>",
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
                "Inquiry reference: " + inquiryId
              ].join("\n")
            })
          });
          notificationSent = emailResponse.ok;
          if (!emailResponse.ok) console.error("Resend notification failed:", emailResponse.status, await emailResponse.text());
        } catch (error) {
          console.error("Email notification error:", error);
        }
        if (insertOk) {
          try {
            await env.DB.prepare("UPDATE inquiries SET email_status = ? WHERE id = ?")
              .bind(notificationSent ? "sent" : "failed", inquiryId).run();
          } catch (error) {
            console.error("Could not update email status:", error);
          }
        }
      }

      if (!insertOk && !notificationSent) {
        const msg = "We could not save your inquiry. Please email contact@excrop.com directly.";
        if (wantsHtml) return htmlResponse("Submission Failed", msg, 500);
        return json({ success: false, error: msg }, 503);
      }

      if (wantsHtml) return htmlResponse("Thank You!", "We have received your inquiry and will reply within 24 hours.");
      return json({ success: true, inquiryId, notificationSent });
    } catch (error) {
      const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
      const msg = (error && error.message) ? error.message : "Unexpected error";
      if (wantsHtml) return htmlResponse("Submission Failed", "Please email us directly at contact@excrop.com. Error: " + escapeHtml(msg), 500);
      return json({ success: false, error: msg }, 500);
    }
  }
};
