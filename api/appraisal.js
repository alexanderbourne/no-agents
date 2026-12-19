// api/appraisal.js
// Appraisal requests from the /agent landing page ($4,990 paid at settlement offer).
// Saves the request as a lead (shows on /leads) and emails an alert via notifyAdmin.
import { notifyAdmin } from './notify-admin.js';

const { KV_REST_API_URL, KV_REST_API_TOKEN } = process.env;

async function kvGet(key) {
  const r = await fetch(`${KV_REST_API_URL}/get/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${KV_REST_API_TOKEN}` },
  });
  if (!r.ok) return null;
  const { result } = await r.json();
  return result ?? null;
}

async function kvSet(key, value) {
  await fetch(`${KV_REST_API_URL}/set/${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_REST_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: value,
  });
}

const clean = (v, max = 200) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, max);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = Object.fromEntries(new URLSearchParams(body)); }
  }
  const wantsJson = (req.headers.accept || '').includes('application/json');

  // Honeypot: bots fill the hidden field. Pretend success.
  if (body.website) return wantsJson ? res.status(200).json({ ok: true }) : res.redirect(303, '/agent?sent=1#appraisal');

  const name = clean(body.name, 100);
  const phone = clean(body.phone, 40);
  const email = clean(body.email, 120);
  const address = clean(body.address, 200);
  const timing = clean(body.timing, 60);

  if (!name || !phone || !address) {
    return wantsJson ? res.status(400).json({ error: 'Name, phone and address are required' }) : res.redirect(303, '/agent#appraisal');
  }

  const now = new Date();
  const lead = {
    id: `lead-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    source: 'agent-landing-appraisal',
    callerName: name,
    callerType: 'seller',
    callbackNumber: phone,
    email,
    property: address,
    enquiry: `Free appraisal request ($4,990 paid at settlement offer). Timing: ${timing || 'not given'}`,
    urgency: timing.startsWith('Selling in the next') || timing.startsWith('Already') ? 'High' : 'Medium',
    actionItems: ['Call within 24 hours to book the appraisal'],
    status: 'new',
    timestamp: now.toISOString(),
    timestampLocal: now.toLocaleString('en-AU', { timeZone: 'Australia/Brisbane' }),
    utm: clean(req.headers.referer, 300),
  };

  let saved = false;
  if (KV_REST_API_URL && KV_REST_API_TOKEN) {
    try {
      await kvSet(`lead:${lead.id}`, JSON.stringify(lead));
      const idsRaw = await kvGet('leads:index');
      let ids = [];
      if (Array.isArray(idsRaw)) ids = idsRaw;
      else if (typeof idsRaw === 'string' && idsRaw) {
        try { const p = JSON.parse(idsRaw); if (Array.isArray(p)) ids = p; } catch { /* leave [] */ }
      }
      ids.unshift(lead.id);
      await kvSet('leads:index', JSON.stringify(ids));
      saved = true;
    } catch (e) {
      console.error('[appraisal] KV error:', e.message);
    }
  }

  const mail = await notifyAdmin({
    subject: `New appraisal request: ${address}`,
    html: `<p><b>${name}</b> wants a free appraisal.</p>
<p>Phone: <a href="tel:${phone.replace(/\s/g, '')}">${phone}</a><br>Email: ${email || 'not given'}<br>Property: ${address}<br>Timing: ${timing || 'not given'}</p>
<p>From the $4,990 paid at settlement page (/agent). Call within 24 hours.</p>`,
  });

  console.log('APPRAISAL_REQUEST:', JSON.stringify({ id: lead.id, saved, mailed: mail.sent }));
  if (!saved && !mail.sent) {
    return wantsJson ? res.status(500).json({ error: 'Could not record request' }) : res.redirect(303, '/agent#appraisal');
  }
  return wantsJson ? res.status(200).json({ ok: true }) : res.redirect(303, '/agent?sent=1#appraisal');
}
