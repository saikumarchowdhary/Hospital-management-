// Supabase Edge Function: send-reminders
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
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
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
    return new Response(JSON.stringify({ error: 'Unauthorized scheduler request.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // Query upcoming confirmed and pending appointments
  const { data: upcoming, error: fetchErr } = await supabaseAdmin
    .from('appointments')
    .select(`
      id, appointment_ref, patient_id, doctor_id, consultation_type, health_issue,
      slot_start, slot_end, status, last_reminder_sent_at,
      patient_user:users!patient_id(id, full_name),
      doctor_user:users!doctor_id(id, full_name)
    `)
    .in('status', ['confirmed', 'pending'])
    .is('started_at', null)
    .gt('slot_start', nowIso);

  if (fetchErr) {
    return new Response(JSON.stringify({ error: fetchErr.message || 'Failed querying appointments.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!upcoming || upcoming.length === 0) {
    return new Response(JSON.stringify({ ok: true, processed: 0, sentCount: 0 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let sentCount = 0;
  const intervalMinutes = 30;
  const intervalMs = intervalMinutes * 60 * 1000;

  for (const apt of upcoming) {
    const slotStartMs = new Date(apt.slot_start).getTime();
    const diffMs = slotStartMs - nowMs;
    const timeFormatted =
      new Date(apt.slot_start).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
      }) + ' UTC';
    const dateFormatted = new Date(apt.slot_start).toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    const fullTimeStr = `${dateFormatted}, ${timeFormatted}`;

    const checkAndSend = async (type: string, triggerCondition: boolean, title: string, patientMsg: string, doctorMsg: string, link = '/appointments') => {
      if (!triggerCondition) return false;

      // Check if already sent
      const { data: existing } = await supabaseAdmin
        .from('reminders_sent')
        .select('id')
        .eq('appointment_id', apt.id)
        .eq('reminder_type', type)
        .limit(1)
        .maybeSingle();

      if (existing) return false;

      // Track in reminders_sent
      await supabaseAdmin.from('reminders_sent').insert([
        { appointment_id: apt.id, user_id: apt.patient_id, reminder_type: type },
        { appointment_id: apt.id, user_id: apt.doctor_id, reminder_type: type },
      ]);

      // Insert notifications for both parties
      await supabaseAdmin.from('notifications').insert([
        {
          user_id: apt.patient_id,
          title,
          body: patientMsg,
          appointment_id: apt.id,
          link,
        },
        {
          user_id: apt.doctor_id,
          title,
          body: doctorMsg,
          appointment_id: apt.id,
          link: '/doctor/queue',
        },
      ]);

      // Update appointment last_reminder_sent_at
      await supabaseAdmin
        .from('appointments')
        .update({ last_reminder_sent_at: new Date().toISOString() })
        .eq('id', apt.id);

      sentCount += 2;
      return true;
    };

    // 1) 24 hours before
    await checkAndSend(
      '24h',
      diffMs <= 24 * 60 * 60 * 1000 && diffMs > 60 * 60 * 1000,
      'Appointment Reminder (24h)',
      `Reminder: Your appointment with your doctor is on ${fullTimeStr}.`,
      `Reminder: Appointment on ${fullTimeStr}. Issue: ${apt.health_issue || 'Consultation'}.`
    );

    // 2) 1 hour before
    await checkAndSend(
      '1h',
      diffMs <= 60 * 60 * 1000 && diffMs > 10 * 60 * 1000,
      'Appointment Reminder (1h)',
      `Reminder: Your appointment is in 1 hour (${fullTimeStr}).`,
      `Reminder: Upcoming appointment in 1 hour (${fullTimeStr}). Issue: ${apt.health_issue || 'Consultation'}.`
    );

    // 3) 10 minutes before (includes Join Call link for audio/video)
    const isOnline = ['audio', 'video'].includes(apt.consultation_type);
    await checkAndSend(
      '10m',
      diffMs <= 10 * 60 * 1000 && diffMs > 0,
      'Appointment Starting Soon (10 min)',
      `Reminder: Your ${apt.consultation_type} consultation starts in 10 minutes. Click to join call room.`,
      `Reminder: Teleconsultation starts in 10 minutes. Click to enter room.`,
      isOnline ? `/appointments/${apt.id}/precall` : '/appointments'
    );

    // 4) Recurring 30-minute interval reminder
    if (diffMs > 0) {
      const lastSentMs = apt.last_reminder_sent_at ? new Date(apt.last_reminder_sent_at).getTime() : 0;
      if (!lastSentMs || nowMs - lastSentMs >= intervalMs) {
        const windowKey = `window_30m_${Math.floor(nowMs / intervalMs)}`;
        await checkAndSend(
          windowKey,
          true,
          'Appointment Reminder',
          `Reminder: Your appointment is scheduled for ${timeFormatted}.`,
          `Reminder: Appointment scheduled at ${timeFormatted}. Issue: ${apt.health_issue || 'Consultation'}.`
        );
      }
    }
  }

  return new Response(JSON.stringify({ ok: true, processed: upcoming.length, sentCount }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
