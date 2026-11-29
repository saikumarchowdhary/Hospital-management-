// Supabase Edge Function: end-consultation
// Deploy via: supabase functions deploy end-consultation
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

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

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Service configuration incomplete.' }), { status: 503, headers: corsHeaders });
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

  const { data: apt, error: aptErr } = await supabaseAdmin
    .from('appointments')
    .select('id, patient_id, doctor_id, status, started_at, ended_at')
    .eq('id', appointmentId)
    .single();

  if (aptErr || !apt) {
    return new Response(JSON.stringify({ error: 'Appointment not found.' }), { status: 404, headers: corsHeaders });
  }

  if (apt.doctor_id !== user.id) {
    return new Response(JSON.stringify({ error: 'Only the assigned doctor can complete this consultation.' }), { status: 403, headers: corsHeaders });
  }

  if (!['in_progress', 'confirmed'].includes(apt.status)) {
    return new Response(JSON.stringify({ error: `Cannot complete consultation from status "${apt.status}".` }), { status: 409, headers: corsHeaders });
  }

  // Enforce notes requirement before marking completed
  const { data: note } = await supabaseAdmin
    .from('consultation_notes')
    .select('id, diagnosis, notes')
    .eq('appointment_id', apt.id)
    .maybeSingle();

  if (!note || (!String(note.diagnosis || '').trim() && !String(note.notes || '').trim())) {
    return new Response(
      JSON.stringify({ error: 'Please save clinical diagnosis and consultation notes before completing.' }),
      { status: 409, headers: corsHeaders }
    );
  }

  const nowMs = Date.now();
  const endedAt = new Date(nowMs).toISOString();
  const startedAtMs = apt.started_at ? new Date(apt.started_at).getTime() : nowMs;
  const durationSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));

  const { data: updated, error: updateErr } = await supabaseAdmin
    .from('appointments')
    .update({
      status: 'completed',
      ended_at: endedAt,
      duration_seconds: durationSeconds,
    })
    .eq('id', apt.id)
    .select('id, status, started_at, ended_at, duration_seconds')
    .single();

  if (updateErr) {
    return new Response(JSON.stringify({ error: 'Unable to finalize consultation.' }), { status: 500, headers: corsHeaders });
  }

  return new Response(JSON.stringify({ ok: true, appointment: updated }), { status: 200, headers: corsHeaders });
});
