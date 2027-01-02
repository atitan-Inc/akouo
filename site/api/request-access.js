// Emails a link to the akouo GitHub repo, once for each address, and keeps the address in Supabase
// (table public.access_requests).
// The website's key can only add rows: it can't read, change or delete the list.
// Environment variables (set in Vercel): SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, BREVO_API_KEY.
const { sendEmail } = require('./_lib')

const REPO = 'https://github.com/atitan-Inc/akouo'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

module.exports = async (req, res) => {
  res.setHeader('cache-control', 'no-store')
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST')
    return res.status(405).json({ error: 'Use POST.' })
  }
  const body = typeof req.body === 'string' ? safeJson(req.body) : req.body || {}
  // Bots fill in the hidden "company" field; pretend it worked and save nothing.
  if (body.company) return res.status(200).json({ ok: true })
  const email = String(body.email || '').trim()
  if (email.length > 254 || !EMAIL.test(email)) return res.status(400).json({ error: 'Enter a full email address.' })

  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return res.status(500).json({ error: 'The sign-up list isn’t set up yet.' })

  const r = await fetch(`${url}/rest/v1/access_requests`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=minimal' },
    body: JSON.stringify({ email, source: 'landing-page' })
  })
  // 409: this address already asked. It is not emailed again, so nobody can use this to fill an inbox.
  if (r.status === 409) return res.status(200).json({ ok: true })
  if (r.ok) {
    try {
      await sendEmail({
        to: email,
        subject: 'Your link to akouo on GitHub',
        text: `Here is akouo on GitHub: ${REPO}\n\nIt is open source, and the Mac and Windows downloads are there too. You're getting this because this address was entered on akouo.ai. If that wasn't you, you can ignore it.`,
        html: `<div style="font-family:Inter,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1b1b1b;text-align:center"><p style="margin:0 0 20px;font-size:16px">Here is akouo on GitHub.</p><p style="margin:0 0 20px"><a href="${REPO}" style="display:inline-block;padding:14px 28px;border-radius:999px;background:#1b1b1b;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none">Open the repo</a></p><p style="margin:0 0 20px;font-size:14px"><a href="${REPO}" style="color:#1b1b1b">${REPO}</a></p><p style="margin:0;font-size:14px;color:#555555">It is open source, and the Mac and Windows downloads are there too. You're getting this because this address was entered on akouo.ai. If that wasn't you, you can ignore it.</p></div>`
      })
    } catch (e) {
      // The website shows the link as well, so the person still gets it.
      console.error('repo link email failed', e.message)
    }
    return res.status(200).json({ ok: true })
  }
  console.error('supabase insert failed', r.status, await r.text())
  return res.status(502).json({ error: 'Couldn’t save your email.' })
}

function safeJson(s) {
  try {
    return JSON.parse(s)
  } catch {
    return {}
  }
}
