// Supabase Edge Function: mark-no-shows
// Scheduled via pg_cron / Supabase Cron every 5 minutes (or authenticated cron webhook)
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { 'Content-Type': 'application/json' } });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const cronSecret = Deno.env.get('CRON_SECRET') ?? '';

  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerSecret = req.headers.get('x-cron-secret') || '';

  const authorized =
    (serviceRoleKey && constantTimeEqual(token, serviceRoleKey)) ||
    (cronSecret && constantTimeEqual(headerSecret, cronSecret));

  if (!authorized) {
    return new Response(JSON.stringify({ error: 'Unauthorized scheduler request.' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
  const cutoffIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();

  const { data: overdue, error: fetchErr } = await supabaseAdmin
    .from('appointments')
    .select('id, patient_id, doctor_id, consultation_type, slot_start')
    .in('status', ['confirmed', 'pending'])
    .is('started_at', null)
    .lte('slot_start', cutoffIso);

  if (fetchErr) {
    return new Response(JSON.stringify({ error: 'Failed to scan overdue appointments.' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }

  if (!overdue || overdue.length === 0) {
    return new Response(JSON.stringify({ ok: true, markedCount: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  const ids = overdue.map((a) => a.id);
  const { error: updateErr } = await supabaseAdmin
    .from('appointments')
    .update({ status: 'no_show' })
    .in('id', ids);

  if (updateErr) {
    return new Response(JSON.stringify({ error: 'Failed to update no-show appointments.' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }

  const notificationsPayload = overdue.flatMap((a) => [
    {
      user_id: a.patient_id,
      title: 'Appointment Marked No-Show',
      body: 'Nobody joined the consultation within 15 minutes of the scheduled start time.',
      appointment_id: a.id,
    },
    {
      user_id: a.doctor_id,
      title: 'Consultation No-Show',
      body: 'Scheduled consultation was automatically marked no-show after 15 minutes with no join.',
      appointment_id: a.id,
    },
  ]);

  await supabaseAdmin.from('notifications').insert(notificationsPayload);

  return new Response(JSON.stringify({ ok: true, markedCount: ids.length, appointmentIds: ids }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
