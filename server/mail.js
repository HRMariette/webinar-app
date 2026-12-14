// E-mails versturen via Brevo. Zonder API-sleutel worden mails alleen in het logboek gezet.
const KEY = process.env.BREVO_API_KEY || '';
const FROM = process.env.MAIL_FROM || '';
const FROM_NAME = process.env.MAIL_FROM_NAME || process.env.BRAND_NAME || 'Webinar';

export const mailEnabled = () => !!(KEY && FROM);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function sendMail({ to, name, subject, html }) {
  if (!mailEnabled()) {
    console.log(`[mail uit] aan ${to}: ${subject}`);
    return { skipped: true };
  }
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: FROM, name: FROM_NAME },
      to: [{ email: to, name }],
      subject,
      htmlContent: html,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error('Mail mislukt', res.status, text.slice(0, 300));
    throw new Error('Mail versturen mislukt');
  }
  return { ok: true };
}

// ---- sjablonen ----
const fmt = (ms) =>
  new Date(ms).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

function layout(brand, color, body) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f6;font-family:Arial,sans-serif;color:#222">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="background:#fff;border-radius:12px;padding:28px">
      <h2 style="margin:0 0 16px;color:${esc(color)}">${esc(brand)}</h2>
      ${body}
    </div>
  </div></body></html>`;
}
const button = (url, label, color) =>
  `<p style="margin:24px 0"><a href="${esc(url)}" style="background:${esc(color)};color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;display:inline-block">${esc(label)}</a></p>`;

export function confirmationMail({ brand, color, reg, webinar, link }) {
  return {
    subject: `Je bent aangemeld: ${webinar.title}`,
    html: layout(brand, color, `
      <p>Hoi ${esc(reg.name)},</p>
      <p>Fijn dat je erbij bent! Je bent aangemeld voor <b>${esc(webinar.title)}</b>.</p>
      <p><b>Wanneer:</b> ${esc(fmt(webinar.starts_at))}</p>
      <p>Via deze knop kom je op het moment zelf binnen. Bewaar deze mail goed.</p>
      ${button(link, 'Naar het webinar', color)}
      <p style="color:#777;font-size:13px">Je krijgt een dag van tevoren en een uur van tevoren nog een herinnering.</p>`),
  };
}

export function reminderMail({ brand, color, reg, webinar, link, when }) {
  return {
    subject: `${when === '1' ? 'Over een uur' : 'Morgen'}: ${webinar.title}`,
    html: layout(brand, color, `
      <p>Hoi ${esc(reg.name)},</p>
      <p>Even een herinnering: <b>${esc(webinar.title)}</b> begint ${when === '1' ? 'over ongeveer een uur' : 'morgen'}.</p>
      <p><b>Wanneer:</b> ${esc(fmt(webinar.starts_at))}</p>
      ${button(link, 'Naar het webinar', color)}
      <p style="color:#777;font-size:13px">Tip: gebruik Chrome of Edge en zorg dat je geluid aanstaat.</p>`),
  };
}

export function thanksMail({ brand, color, reg, webinar, link, text }) {
  return {
    subject: `Bedankt voor je deelname: ${webinar.title}`,
    html: layout(brand, color, `
      <p>Hoi ${esc(reg.name)},</p>
      <p>${text ? esc(text).replace(/\n/g, '<br>') : `Bedankt dat je erbij was bij <b>${esc(webinar.title)}</b>!`}</p>
      ${webinar.replay_url ? '<p>Je kunt het webinar hier terugkijken:</p>' + button(link, 'Terugkijken', color) : ''}
      ${webinar.handouts_url ? `<p>De handouts vind je hier: <a href="${esc(webinar.handouts_url)}">${esc(webinar.handouts_url)}</a></p>` : ''}`),
  };
}
