// Supabase Edge Function: join-consultation
// Deploy via: supabase functions deploy join-consultation
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, TELECONSULT_ROOM_HMAC_SECRET, VITE_JITSI_DOMAIN

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

function buildCorsHeaders(req: Request) {
  const allowedOrigin = Deno.env.get('ALLOWED_ORIGIN') || req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-requested-with',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  };
}

async function deriveRoomName(roomId: string, appointmentId: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${roomId}:${appointmentId}`)
  );
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `careline-tc-${hex.slice(0, 28)}`;
}

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const roomSecret = Deno.env.get('TELECONSULT_ROOM_HMAC_SECRET') || serviceRoleKey;

  if (!supabaseUrl || !anonKey || !serviceRoleKey || !roomSecret) {
    return new Response(JSON.stringify({ error: 'Teleconsultation service is not configured.' }), { status: 503, headers: corsHeaders });
  }

  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Missing authentication token.' }), { status: 401, headers: corsHeaders });
  }

  const supabaseUser = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

  const { data: { user }, error: authErr } = await supabaseUser.auth.getUser();
  if (authErr || !user) {
    return new Response(JSON.stringify({ error: 'Unauthorized session.' }), { status: 401, headers: corsHeaders });
  }

  let body: { appointment_id?: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), { status: 400, headers: corsHeaders });
  }

  const appointmentId = String(body?.appointment_id || '').trim();
  if (!appointmentId) {
    return new Response(JSON.stringify({ error: 'appointment_id is required.' }), { status: 400, headers: corsHeaders });
  }

  // Fetch appointment using service role (never expose raw room_id to client)
  const { data: apt, error: aptErr } = await supabaseAdmin
    .from('appointments')
    .select('id, patient_id, doctor_id, consultation_type, room_id, status, slot_start, slot_end, started_at')
    .eq('id', appointmentId)
    .single();

  if (aptErr || !apt) {
    return new Response(JSON.stringify({ error: 'Appointment not found.' }), { status: 404, headers: corsHeaders });
  }

  const isPatient = apt.patient_id === user.id;
  const isDoctor = apt.doctor_id === user.id;
  if (!isPatient && !isDoctor) {
    return new Response(JSON.stringify({ error: 'You are not authorized to join this consultation.' }), { status: 403, headers: corsHeaders });
  }

  if (!['audio', 'video'].includes(apt.consultation_type)) {
    return new Response(JSON.stringify({ error: 'In-person appointments do not have an online call room.' }), { status: 400, headers: corsHeaders });
  }

  if (!['confirmed', 'in_progress'].includes(apt.status)) {
    return new Response(JSON.stringify({ error: `Cannot join a consultation with status "${apt.status}".` }), { status: 409, headers: corsHeaders });
  }

  const nowMs = Date.now();
  const slotStartMs = new Date(apt.slot_start).getTime();
  const slotEndMs = new Date(apt.slot_end).getTime();
  const windowOpenMs = slotStartMs - 10 * 60 * 1000;

  if (!Number.isFinite(slotStartMs) || !Number.isFinite(slotEndMs)) {
    return new Response(JSON.stringify({ error: 'Invalid appointment time window.' }), { status: 400, headers: corsHeaders });
  }

  if (nowMs < windowOpenMs) {
    const minsRemaining = Math.ceil((windowOpenMs - nowMs) / 60000);
    return new Response(
      JSON.stringify({
        error: `Call room opens 10 minutes before your slot (in ${minsRemaining} min).`,
        code: 'WINDOW_NOT_OPEN',
        serverNow: new Date(nowMs).toISOString(),
      }),
      { status: 403, headers: corsHeaders }
    );
  }

  if (nowMs > slotEndMs) {
    return new Response(
      JSON.stringify({
        error: 'This consultation time window has already ended.',
        code: 'WINDOW_ENDED',
        serverNow: new Date(nowMs).toISOString(),
      }),
      { status: 403, headers: corsHeaders }
    );
  }

  const isFirstJoin = !apt.started_at || apt.status === 'confirmed';
  const startedAt = apt.started_at || new Date(nowMs).toISOString();

  if (isFirstJoin) {
    await supabaseAdmin
      .from('appointments')
      .update({
        status: 'in_progress',
        started_at: startedAt,
      })
      .eq('id', apt.id);

    if (isDoctor) {
      await supabaseAdmin.from('notifications').insert({
        user_id: apt.patient_id,
        title: 'Doctor is waiting',
        body: 'Your doctor has entered the teleconsultation room and is ready for your call.',
        appointment_id: apt.id,
      });
    }
  }

  const roomName = await deriveRoomName(String(apt.room_id), String(apt.id), roomSecret);
  const displayName =
    (user.user_metadata?.full_name as string) ||
    (isDoctor ? 'Attending Physician' : 'Patient');

  return new Response(
    JSON.stringify({
      roomName,
      jitsiDomain: Deno.env.get('VITE_JITSI_DOMAIN') || 'meet.jit.si',
      consultationType: apt.consultation_type,
      role: isDoctor ? 'doctor' : 'patient',
      displayName,
      startedAt,
      slotStart: apt.slot_start,
      slotEnd: apt.slot_end,
      serverNow: new Date(nowMs).toISOString(),
    }),
    { status: 200, headers: corsHeaders }
  );
});
