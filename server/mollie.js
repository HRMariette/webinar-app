// Betalingen via Mollie (iDEAL e.d.). Zonder API-sleutel staan betaalde tickets uit.
const KEY = process.env.MOLLIE_API_KEY || '';
export const paymentsEnabled = () => !!KEY;

async function call(path, opts = {}) {
  const res = await fetch('https://api.mollie.com/v2' + path, {
    ...opts,
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || 'Betaling mislukt');
  return data;
}

export function createPayment({ cents, description, redirectUrl, webhookUrl, metadata }) {
  return call('/payments', {
    method: 'POST',
    body: JSON.stringify({
      amount: { currency: 'EUR', value: (cents / 100).toFixed(2) },
      description,
      redirectUrl,
      webhookUrl,
      metadata,
      locale: 'nl_NL',
    }),
  });
}

export const getPayment = (id) => call('/payments/' + encodeURIComponent(id));
