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

async function readJsonWithLimit(request, maxBytes) {
  if (!request.body) throw new Error("empty");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

async function verifyTurnstile(token, request, env) {
  if (!env.TURNSTILE_SECRET_KEY) {
    throw new Error("Turnstile is not configured.");
  }
  if (typeof token !== "string" || token.length < 1 || token.length > 2048) {
    return false;
  }
  const form = new URLSearchParams();
  form.set("secret", env.TURNSTILE_SECRET_KEY);
  form.set("response", token);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.set("remoteip", ip);

  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form
  });
  if (!response.ok) return false;
  const result = await response.json();
  if (env.TURNSTILE_ALLOWED_HOSTNAME && result.hostname !== env.TURNSTILE_ALLOWED_HOSTNAME) {
    return false;
  }
  return result.success === true;
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ success: false, error: "Inquiry storage is not configured." }, 503);
  if (!env.IP_HASH_SALT) return json({ success: false, error: "Contact API security configuration is incomplete." }, 503);

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return json({ success: false, error: "Content-Type must be application/json." }, 415);
  }

  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader && Number(lengthHeader) > 12000) {
    return json({ success: false, error: "Request is too large." }, 413);
  }

  let body;
  try {
    body = await readJsonWithLimit(request, 12000);
  } catch (error) {
    if (error.message === "too_large") {
      return json({ success: false, error: "Request is too large." }, 413);
    }
    return json({ success: false, error: "Invalid request body." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ success: false, error: "Invalid request body." }, 400);
  }

  // Honeypot: silently accept bot submissions without storing or notifying.
  if (typeof body.fax_number_check === "string" && body.fax_number_check.trim()) {
    return json({ success: true });
  }

  let turnstileValid = false;
  try {
    turnstileValid = await verifyTurnstile(body.turnstile_token, request, env);
  } catch (error) {
    console.error("Turnstile verification configuration/error:", error.message);
    return json({ success: false, error: "The inquiry form is temporarily unavailable. Please contact us by email." }, 503);
  }
  if (!turnstileValid) {
    return json({ success: false, error: "Please complete the security check and try again." }, 403);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const pageUrl = typeof body.page_url === "string" ? body.page_url.slice(0, 1000) : "";

  if (name.length < 2 || name.length > 120) {
    return json({ success: false, error: "Please enter a name between 2 and 120 characters." }, 400);
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ success: false, error: "Please enter a valid email address." }, 400);
  }
  if (message.length > 5000) {
    return json({ success: false, error: "Message must be 5,000 characters or fewer." }, 400);
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipHash = await sha256(ip + env.IP_HASH_SALT);
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM inquiries WHERE ip_hash = ? AND created_at >= datetime('now', '-10 minutes')"
  ).bind(ipHash).first();

  if ((recent?.total || 0) >= 5) {
    return json({ success: false, error: "Too many inquiries. Please try again later." }, 429);
  }

  const userAgent = (request.headers.get("User-Agent") || "").slice(0, 500);
  // The existing D1 migration defines id as INTEGER PRIMARY KEY AUTOINCREMENT.
  // Let SQLite generate the ID instead of inserting a UUID into that column.
  const insertResult = await env.DB.prepare(
    "INSERT INTO inquiries (name, email, message, page_url, ip_hash, user_agent, status, email_status) VALUES (?, ?, ?, ?, ?, ?, 'new', 'pending')"
  ).bind(name, email, message || null, pageUrl || null, ipHash, userAgent).run();
  const inquiryId = String(insertResult.meta?.last_row_id || "");
  if (!inquiryId) {
    console.error("Inquiry insert did not return a row ID.");
    return json({ success: false, error: "Unable to save your inquiry. Please try again." }, 500);
  }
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
          subject: "New ExCrop website inquiry from " + name,
          text: [
            "A new inquiry was submitted on excrop.com.",
            "",
            "Name: " + name,
            "Email: " + email,
            "Message:",
            message || "(No message provided)",
            "",
            "Page: " + pageUrl,
            "Inquiry ID: " + inquiryId
          ].join("\n")
        })
      });
      notificationSent = emailResponse.ok;
      if (!emailResponse.ok) {
        console.error("Resend notification failed:", emailResponse.status, await emailResponse.text());
      }
    } catch (error) {
      console.error("Email notification error:", error);
    }
    await env.DB.prepare("UPDATE inquiries SET email_status = ? WHERE id = ?")
      .bind(notificationSent ? "sent" : "failed", inquiryId).run();
  }

  return json({ success: true, inquiryId, notificationSent });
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
