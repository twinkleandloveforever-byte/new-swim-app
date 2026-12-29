// Swim with Stars billing. Runs as a Supabase Edge Function. Secrets come from the function environment.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const money = cents => '$' + (cents / 100).toFixed(2);

function tools(env) {
  const base = env('SUPABASE_URL');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  const stripeKey = env('STRIPE_SECRET_KEY');

  async function db(path, { method = 'GET', body, prefer } = {}) {
    const res = await fetch(`${base}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: service,
        Authorization: `Bearer ${service}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Database ${res.status}: ${text}`);
    return text ? JSON.parse(text) : null;
  }

  async function stripe(path, params, idempotencyKey, version) {
    if (!stripeKey) throw new Error('STRIPE_SECRET_KEY is not set');
    const res = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: params ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        ...(version ? { 'Stripe-Version': version } : {})
      },
      body: params ? new URLSearchParams(params).toString() : undefined
    });
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data.error?.message || 'Stripe error');
      err.declined = data.error?.type === 'card_error';
      err.intent = data.error?.payment_intent?.id || null;
      throw err;
    }
    return data;
  }

  // Returns { ok, intent, message }. Throws only when the outcome is unknown.
  async function charge(customer, amount, description, key) {
    try {
      const intent = await stripe('payment_intents', {
        amount: String(amount),
        currency: 'usd',
        customer: customer.stripe_customer_id,
        payment_method: customer.stripe_payment_method_id,
        off_session: 'true',
        confirm: 'true',
        'automatic_payment_methods[enabled]': 'true',
        'automatic_payment_methods[allow_redirects]': 'never',
        description
      }, key);
      return intent.status === 'succeeded'
        ? { ok: true, intent: intent.id }
        : { ok: false, intent: intent.id, message: 'Your bank needs more verification.' };
    } catch (err) {
      if (!err.declined) throw err;
      return { ok: false, intent: err.intent, message: err.message };
    }
  }

  async function email(to, subject, text) {
    if (!to) return;
    try {
      await fetch(`${base}/functions/v1/send-swim-notification`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${service}`, apikey: service, 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'billing', from: 'Swim with Stars <reminders@swimwithStars.com>', to: [to], subject, text })
      });
    } catch (err) {
      console.warn('Billing email failed:', err.message);
    }
  }

  const customerOf = async userId => (await db(`billing_customers?user_id=eq.${userId}&select=*`))[0] || null;
  const profileOf = async userId => (await db(`profiles?id=eq.${userId}&select=email,full_name,role`))[0] || null;
  const priceOf = async key => (await db(`package_prices?lookup_key=eq.${encodeURIComponent(key)}&select=*`))[0] || null;
  const patchCustomer = (userId, body) => db(`billing_customers?user_id=eq.${userId}`, { method: 'PATCH', body });
  const rpc = (name, body) => db(`rpc/${name}`, { method: 'POST', body });

  return { base, service, db, rpc, stripe, charge, email, customerOf, profileOf, priceOf, patchCustomer };
}

const label = price => `${price.classes} x ${price.duration_mins} minute lesson(s)`;

async function setupSession(t, user, customer, metadata, returnUrl) {
  const back = new URL(returnUrl);
  if (back.protocol !== 'https:' && back.hostname !== 'localhost') throw new Error('Unsafe return address');
  back.search = '';
  back.hash = '';
  // The card form is shown inside our own page (Stripe's embedded form), so card numbers never reach us
  const session = await t.stripe('checkout/sessions', {
    mode: 'setup',
    ui_mode: 'embedded_page',
    redirect_on_completion: 'if_required',
    'allowed_payment_method_types[0]': 'card',
    currency: 'usd',
    customer: customer.stripe_customer_id,
    return_url: `${back.href}?billing_session={CHECKOUT_SESSION_ID}`,
    'metadata[user_id]': user.id,
    ...Object.fromEntries(Object.entries(metadata).map(([k, v]) => [`metadata[${k}]`, v]))
  }, null, '2026-09-30.endive');
  return { clientSecret: session.client_secret, sessionId: session.id };
}

async function payNow(t, user, customer, price, key, sessionId) {
  const result = await t.charge(customer, price.amount_cents, `Swim with Stars: ${label(price)}`, key);
  if (!result.ok) return { declined: true, message: result.message };
  await t.rpc('record_purchase', {
    p_user: user.id, p_lookup: price.lookup_key, p_status: 'paid', p_intent: result.intent, p_session: sessionId || null
  });
  return { ok: true, charged: price.amount_cents };
}

async function chargeFailed(t, user, customer) {
  const failed = await t.db(`package_purchases?user_id=eq.${user.id}&status=eq.failed&select=*`);
  for (const p of failed) {
    const result = await t.charge(customer, p.amount_cents, `Swim with Stars: ${label(p)}`,
      `fix:${p.id}:${customer.stripe_payment_method_id}`);
    await t.rpc('finish_charge', { p_purchase: p.id, p_ok: result.ok, p_intent: result.intent, p_error: result.message || null });
    if (!result.ok) return { declined: true, message: result.message };
  }
  await t.patchCustomer(user.id, { bookings_paused: false });
  return { ok: true, fixed: failed.length };
}

export async function handleClient(req, env) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const t = tools(env);
    const auth = req.headers.get('Authorization') || '';
    const who = await fetch(`${t.base}/auth/v1/user`, { headers: { apikey: t.service, Authorization: auth } });
    if (!who.ok) return reply({ error: 'Please log in again.' }, 401);
    const user = await who.json();
    const profile = await t.profileOf(user.id);
    if (!profile || String(profile.role || 'client').toLowerCase() !== 'client') {
      return reply({ error: 'Packages apply to client accounts.' }, 403);
    }
    const body = await req.json();
    let customer = await t.customerOf(user.id);

    const ensureCustomer = async () => {
      if (customer) return customer;
      const made = await t.stripe('customers', {
        email: profile.email || user.email || '', name: profile.full_name || '', 'metadata[user_id]': user.id
      }, `customer:${user.id}`);
      customer = (await t.db('billing_customers?on_conflict=user_id', {
        method: 'POST',
        body: { user_id: user.id, stripe_customer_id: made.id },
        prefer: 'resolution=merge-duplicates,return=representation'
      }))[0];
      return customer;
    };

    if (body.action === 'buy') {
      if (body.accepted !== true) return reply({ error: 'Please accept the payment terms.' }, 400);
      if (customer?.bookings_paused) return reply({ declined: true, paused: true });
      const price = await t.priceOf(String(body.lookupKey || ''));
      if (!price) return reply({ error: 'Unknown package.' }, 400);
      const earlier = await t.db(`package_purchases?user_id=eq.${user.id}&select=id&limit=1`);
      if (earlier.length && customer?.stripe_payment_method_id) {
        if (!/^[\w-]{8,64}$/.test(body.requestId || '')) return reply({ error: 'Missing request id.' }, 400);
        return reply(await payNow(t, user, customer, price, `buy:${user.id}:${body.requestId}`));
      }
      await ensureCustomer();
      return reply(await setupSession(t, user, customer, { purpose: 'buy', lookup_key: price.lookup_key }, body.returnUrl));
    }

    if (body.action === 'update_card') {
      await ensureCustomer();
      return reply(await setupSession(t, user, customer, { purpose: 'card' }, body.returnUrl));
    }

    if (body.action === 'complete') {
      const id = String(body.sessionId || '');
      if (!/^cs_\w+$/.test(id)) return reply({ error: 'Unknown checkout session.' }, 400);
      const session = await t.stripe(`checkout/sessions/${id}?expand[]=setup_intent.payment_method`);
      if (session.metadata?.user_id !== user.id || session.status !== 'complete') {
        return reply({ error: 'This checkout was not completed.' }, 400);
      }
      const done = await t.db(`package_purchases?stripe_setup_session_id=eq.${id}&select=id`);
      if (done.length) return reply({ ok: true, repeat: true });
      const method = session.setup_intent?.payment_method;
      if (!method?.id || !customer) return reply({ error: 'No card was saved.' }, 400);
      const card = {
        stripe_payment_method_id: method.id,
        card_brand: method.card?.brand || null,
        card_last4: method.card?.last4 || null,
        terms_accepted_at: new Date().toISOString()
      };
      await t.patchCustomer(user.id, card);
      customer = { ...customer, ...card };

      if (customer.bookings_paused) return reply(await chargeFailed(t, user, customer));
      if (session.metadata.purpose !== 'buy') return reply({ ok: true, cardSaved: true });

      const price = await t.priceOf(session.metadata.lookup_key);
      if (!price) return reply({ error: 'Unknown package.' }, 400);
      const earlier = await t.db(`package_purchases?user_id=eq.${user.id}&select=id&limit=1`);
      if (earlier.length) return reply(await payNow(t, user, customer, price, `session:${id}`, id));
      await t.rpc('record_purchase', {
        p_user: user.id, p_lookup: price.lookup_key, p_status: 'awaiting_first_lesson', p_intent: null, p_session: id
      });
      await t.email(profile.email, 'Your lesson package: when you will be charged',
        `Hi ${profile.full_name || 'there'},\n\nYour ${label(price)} package is ready to book. Your saved card will be charged ` +
        `${money(price.amount_cents)} after your first ${price.duration_mins} minute lesson from this package has ended.\n\n` +
        'All sales are final except billing errors or lessons we cannot provide; unused lessons stay as credit.');
      return reply({ ok: true, later: true, charged: price.amount_cents });
    }

    if (body.action === 'remove_card') {
      if (!customer?.stripe_payment_method_id) return reply({ ok: true });
      const owed = await t.db(`package_purchases?user_id=eq.${user.id}&status=neq.paid&select=id`);
      if (owed.length) return reply({ error: 'This card has a payment still due. You can replace it instead.' }, 400);
      await t.stripe(`payment_methods/${customer.stripe_payment_method_id}/detach`, {});
      await t.patchCustomer(user.id, { stripe_payment_method_id: null, card_brand: null, card_last4: null });
      return reply({ ok: true });
    }

    return reply({ error: 'Unknown action.' }, 400);
  } catch (err) {
    console.error(err);
    return reply({ error: 'Payment could not be processed. Please try again.' }, 500);
  }
}

export async function handleDue(req, env) {
  try {
    const t = tools(env);
    const cron = await t.db('billing_cron?select=secret&limit=1');
    if (!cron[0] || req.headers.get('x-cron-secret') !== cron[0].secret) return reply({ error: 'Not allowed' }, 401);
    if (!env('STRIPE_SECRET_KEY')) return reply({ error: 'Stripe is not set up' }, 500);
    const due = await t.rpc('claim_due_purchases', {});
    let paid = 0;
    let declined = 0;
    for (const p of due) {
      try {
        const customer = await t.customerOf(p.user_id);
        const result = customer?.stripe_payment_method_id
          ? await t.charge(customer, p.amount_cents, `Swim with Stars: ${label(p)}`, `due:${p.id}`)
          : { ok: false, intent: null, message: 'No card on file' };
        await t.rpc('finish_charge', { p_purchase: p.id, p_ok: result.ok, p_intent: result.intent, p_error: result.message || null });
        if (result.ok) { paid++; continue; }
        declined++;
        const profile = await t.profileOf(p.user_id);
        await t.email(profile?.email, 'Your card was declined',
          `Hi ${profile?.full_name || 'there'},\n\nWe could not charge ${money(p.amount_cents)} for your ${label(p)} package. ` +
          'New bookings are paused. Log in, try to book, and update your payment method to continue.');
      } catch (err) {
        console.error('Charge left for retry:', p.id, err.message);
      }
    }
    return reply({ due: due.length, paid, declined });
  } catch (err) {
    console.error(err);
    return reply({ error: 'Failed' }, 500);
  }
}
