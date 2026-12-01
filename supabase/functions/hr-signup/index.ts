// Supabase Edge Function: hr-signup
// Deploy via: supabase functions deploy hr-signup
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, HR_SELF_SIGNUP_AUTO_APPROVE, HR_SIGNUP_RATE_LIMIT_MAX

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface RateWindow {
  count: number;
  resetAt: number;
}

const ipRateMap = new Map<string, RateWindow>();
const RATE_WINDOW_MS = 15 * 60 * 1000;

function buildCorsHeaders(req: Request) {
  const allowedOrigin = Deno.env.get('ALLOWED_ORIGIN') || req.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-requested-with',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  };
}

function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for') || '';
  return forwarded.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
}

function checkRateLimit(ip: string, maxAttempts: number): boolean {
  const now = Date.now();
  const entry = ipRateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    ipRateMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  ipRateMap.set(ip, entry);
  return entry.count <= maxAttempts;
}

function isAutoApproveEnabled(): boolean {
  const raw = (Deno.env.get('HR_SELF_SIGNUP_AUTO_APPROVE') ?? 'true').trim().toLowerCase();
  return !['false', '0', 'no', 'off'].includes(raw);
}

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: corsHeaders });
  }

  const maxRate = Math.max(3, Number(Deno.env.get('HR_SIGNUP_RATE_LIMIT_MAX') || 10));
  const clientIp = getClientIp(req);
  if (!checkRateLimit(clientIp, maxRate)) {
    return new Response(
      JSON.stringify({ error: 'Too many HR sign-up attempts. Please try again in 15 minutes.' }),
      { status: 429, headers: corsHeaders }
    );
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'HR signup service is not configured.' }), { status: 503, headers: corsHeaders });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), { status: 400, headers: corsHeaders });
  }

  // Bot protection: honeypot field & instantaneous submission timing guard
  const honeypot = String(body.website ?? '').trim();
  if (honeypot.length > 0) {
    return new Response(JSON.stringify({ error: 'Automated submission rejected.' }), { status: 400, headers: corsHeaders });
  }
  const formStartedAt = Number(body.form_started_at ?? 0);
  if (Number.isFinite(formStartedAt) && formStartedAt > 0 && Date.now() - formStartedAt < 600) {
    return new Response(JSON.stringify({ error: 'Please complete the form before submitting.' }), { status: 400, headers: corsHeaders });
  }

  // Never trust client-supplied role overrides
  const clientRequestedRole = String(body.role ?? body.account_type ?? 'hr').trim().toLowerCase();
  if (clientRequestedRole && clientRequestedRole !== 'hr') {
    return new Response(
      JSON.stringify({ error: 'Self-service HR signup can only provision the hr role.' }),
      { status: 403, headers: corsHeaders }
    );
  }

  const fullName = String(body.full_name ?? '').trim();
  const email = String(body.email ?? '').trim().toLowerCase();
  const phone = String(body.phone ?? body.mobile ?? '').trim();
  const password = String(body.password ?? '');
  const confirmPassword = body.confirm_password !== undefined ? String(body.confirm_password) : password;
  const employeeId = String(body.employee_id ?? '').trim();
  const departmentId = body.department_id ? String(body.department_id).trim() : null;

  if (fullName.length < 2) {
    return new Response(JSON.stringify({ error: 'Full name is required (at least 2 characters).' }), { status: 400, headers: corsHeaders });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return new Response(JSON.stringify({ error: 'Please enter a valid work email address.' }), { status: 400, headers: corsHeaders });
  }
  if (phone.replace(/\D/g, '').length < 6) {
    return new Response(JSON.stringify({ error: 'Please enter a valid phone number.' }), { status: 400, headers: corsHeaders });
  }
  if (password.length < 8 || !/\d/.test(password)) {
    return new Response(
      JSON.stringify({ error: 'Password must be at least 8 characters and include at least one number.' }),
      { status: 400, headers: corsHeaders }
    );
  }
  if (password !== confirmPassword) {
    return new Response(JSON.stringify({ error: 'Passwords do not match.' }), { status: 400, headers: corsHeaders });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
  const supabasePublic = createClient(supabaseUrl, anonKey);

  // Friendly duplicate email / employee ID checks
  const { data: existingProfile } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .ilike('email', email)
    .maybeSingle();

  if (existingProfile) {
    return new Response(
      JSON.stringify({ error: 'An account with this email address already exists. Please sign in instead.' }),
      { status: 409, headers: corsHeaders }
    );
  }

  if (employeeId) {
    const { data: dupEmp } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .ilike('employee_id', employeeId)
      .maybeSingle();
    if (dupEmp) {
      return new Response(JSON.stringify({ error: 'This Employee ID is already registered.' }), { status: 409, headers: corsHeaders });
    }
  }

  const autoApprove = isAutoApproveEnabled();
  const targetStatus = autoApprove ? 'active' : 'pending';
  const assignedEmpCode = employeeId || `HR-${Date.now().toString().slice(-6)}`;

  // Create Supabase Auth user with email_confirm: true (no email or OTP verification required)
  // Role 'hr' is enforced server-side via app_metadata and profiles table.
  const { data: createdAuth, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone },
    app_metadata: { role: 'hr', account_status: targetStatus },
  });

  if (createErr || !createdAuth.user) {
    const msg = createErr?.message || 'Unable to create HR account.';
    const isDup = /already|registered|exists/i.test(msg);
    return new Response(
      JSON.stringify({ error: isDup ? 'An account with this email address already exists.' : msg }),
      { status: isDup ? 409 : 400, headers: corsHeaders }
    );
  }

  const userId = createdAuth.user.id;

  const { error: profileErr } = await supabaseAdmin.from('profiles').upsert({
    id: userId,
    user_code: assignedEmpCode,
    full_name: fullName,
    email,
    phone,
    role: 'hr',
    status: targetStatus,
    employee_id: assignedEmpCode,
    department_id: departmentId,
  });

  if (profileErr) {
    await supabaseAdmin.auth.admin.deleteUser(userId);
    return new Response(JSON.stringify({ error: profileErr.message }), { status: 500, headers: corsHeaders });
  }

  await supabaseAdmin.from('hr_profiles').upsert({
    user_id: userId,
    employee_id_ref: assignedEmpCode,
    department_id: departmentId,
    status: targetStatus,
  });

  if (autoApprove) {
    await supabaseAdmin.from('employees').upsert({
      user_id: userId,
      employee_code: assignedEmpCode,
      full_name: fullName,
      email,
      phone,
      role: 'hr',
      department_id: departmentId,
      designation: 'HR Coordinator',
      employment_status: 'Active',
    });
  }

  await supabaseAdmin.from('hr_audit_logs').insert({
    actor_user_id: userId,
    actor_role: 'hr',
    action: autoApprove ? 'hr.self_signup_active' : 'hr.self_signup_pending',
    entity_type: 'profiles',
    entity_id: userId,
    details: { email, employee_id: assignedEmpCode, auto_approve: autoApprove, ip: clientIp },
  });

  if (!autoApprove) {
    return new Response(
      JSON.stringify({
        pendingApproval: true,
        status: 'pending',
        message: 'HR account created and awaiting administrator approval before sign-in.',
        user: {
          id: userId,
          full_name: fullName,
          email,
          phone,
          role: 'hr',
          status: 'pending',
          employee_id: assignedEmpCode,
        },
      }),
      { status: 201, headers: corsHeaders }
    );
  }

  const { data: signInData, error: signInErr } = await supabasePublic.auth.signInWithPassword({
    email,
    password,
  });

  if (signInErr || !signInData.session) {
    return new Response(
      JSON.stringify({
        status: 'active',
        pendingApproval: false,
        message: 'HR account created successfully. Please sign in with your email and password.',
        user: { id: userId, full_name: fullName, email, phone, role: 'hr', status: 'active', employee_id: assignedEmpCode },
      }),
      { status: 201, headers: corsHeaders }
    );
  }

  return new Response(
    JSON.stringify({
      accessToken: signInData.session.access_token,
      access_token: signInData.session.access_token,
      refreshToken: signInData.session.refresh_token,
      session: signInData.session,
      status: 'active',
      pendingApproval: false,
      message: 'HR account created and signed in.',
      user: {
        id: userId,
        full_name: fullName,
        email,
        phone,
        role: 'hr',
        status: 'active',
        employee_id: assignedEmpCode,
      },
    }),
    { status: 201, headers: corsHeaders }
  );
});
