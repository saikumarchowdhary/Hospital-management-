import { apiRequest } from '../../../lib/api';
import { getJitsiDomain, getSupabaseClient, isSupabaseConfigured } from '../../../lib/supabaseClient';

async function hasActiveSupabaseSession() {
  if (!isSupabaseConfigured()) return false;
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { data } = await client.auth.getSession();
    return Boolean(data?.session?.access_token);
  } catch {
    return false;
  }
}

export async function fetchServerTime() {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data, error } = await client.rpc('get_server_time');
    if (!error && data) {
      return { serverNow: new Date(data).toISOString() };
    }
  }
  return apiRequest('/api/teleconsult/server-time');
}

export async function fetchTeleconsultPolicy() {
  return apiRequest('/api/teleconsult/policy');
}

export async function createSlotHold(payload) {
  return apiRequest('/api/teleconsult/holds', {
    method: 'POST',
    body: payload,
  });
}

export async function releaseSlotHold(holdRef) {
  return apiRequest(`/api/teleconsult/holds/${encodeURIComponent(holdRef)}`, {
    method: 'DELETE',
  });
}

export async function confirmAppointmentPayment(appointmentId) {
  return apiRequest(`/api/teleconsult/appointments/${encodeURIComponent(appointmentId)}/confirm-payment`, {
    method: 'POST',
    body: {},
  });
}

export async function fetchDepartments() {
  const res = await apiRequest('/api/teleconsult/departments');
  return res.departments || [];
}

export async function fetchDoctors(departmentId = '') {
  const query = departmentId ? `?department_id=${encodeURIComponent(departmentId)}` : '';
  const res = await apiRequest(`/api/teleconsult/doctors${query}`);
  return res.doctors || [];
}

export async function fetchAvailableSlots(doctorId, dateStr) {
  if (!doctorId || !dateStr) return { slots: [], serverNow: new Date().toISOString() };
  return apiRequest(
    `/api/teleconsult/slots?doctor_id=${encodeURIComponent(doctorId)}&date=${encodeURIComponent(dateStr)}`
  );
}

export async function fetchAppointments(filter = {}) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    let query = client
      .from('appointments')
      .select(
        'id, appointment_ref, patient_id, doctor_id, department_id, slot_start, slot_end, consultation_type, health_issue, status, started_at, ended_at, duration_seconds, consent_given, created_at, updated_at, consultation_notes(diagnosis, notes, prescription, follow_up_date, updated_at)'
      )
      .order('slot_start', { ascending: false });

    if (filter.consultationType) {
      query = query.eq('consultation_type', filter.consultationType);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(error.message || 'Unable to load appointments.');
    }
    const appointments = (data || []).map((row) => {
      const note = Array.isArray(row.consultation_notes) ? row.consultation_notes[0] : row.consultation_notes;
      return {
        ...row,
        has_notes: Boolean(note),
        note_diagnosis: note?.diagnosis || '',
        note_body: note?.notes || '',
        note_prescription: note?.prescription || '',
        note_follow_up_date: note?.follow_up_date || null,
      };
    });
    const hasConsent = appointments.some((a) => Boolean(a.consent_given));
    const serverTimeRes = await fetchServerTime();
    return { appointments, hasConsent, serverNow: serverTimeRes.serverNow };
  }

  const query = filter.consultationType
    ? `?consultation_type=${encodeURIComponent(filter.consultationType)}`
    : '';
  return apiRequest(`/api/teleconsult/appointments${query}`);
}

export async function fetchAppointmentById(id) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('appointments')
      .select(
        'id, appointment_ref, patient_id, doctor_id, department_id, slot_start, slot_end, consultation_type, health_issue, status, started_at, ended_at, duration_seconds, consent_given, created_at, updated_at, consultation_notes(diagnosis, notes, prescription, follow_up_date, updated_at)'
      )
      .eq('id', id)
      .single();
    if (error) throw new Error(error.message || 'Appointment not found.');
    const note = Array.isArray(data.consultation_notes) ? data.consultation_notes[0] : data.consultation_notes;
    const serverTimeRes = await fetchServerTime();
    return {
      appointment: {
        ...data,
        has_notes: Boolean(note),
        note_diagnosis: note?.diagnosis || '',
        note_body: note?.notes || '',
        note_prescription: note?.prescription || '',
        note_follow_up_date: note?.follow_up_date || null,
      },
      serverNow: serverTimeRes.serverNow,
    };
  }
  return apiRequest(`/api/teleconsult/appointments/${encodeURIComponent(id)}`);
}

export async function createAppointment(payload) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data: authData } = await client.auth.getUser();
    const userId = authData?.user?.id;
    const { data, error } = await client
      .from('appointments')
      .insert({
        patient_id: userId,
        doctor_id: payload.doctor_id,
        department_id: payload.department_id ? String(payload.department_id) : null,
        slot_start: payload.slot_start,
        slot_end: payload.slot_end,
        consultation_type: payload.consultation_type,
        health_issue: payload.health_issue,
        consent_given: Boolean(payload.consent_given),
        attachments_json: payload.attachments ? JSON.stringify(payload.attachments) : '[]',
        status: 'pending',
      })
      .select('id, appointment_ref, patient_id, doctor_id, department_id, slot_start, slot_end, consultation_type, health_issue, status, consent_given, attachments_json')
      .single();

    if (error) {
      if (error.code === '23505' || String(error.message || '').toLowerCase().includes('unique')) {
        throw new Error('This slot was just taken, please pick another.');
      }
      throw new Error(error.message || 'Failed to schedule appointment.');
    }
    return { appointment: data };
  }

  return apiRequest('/api/teleconsult/appointments', {
    method: 'POST',
    body: payload,
  });
}

export async function updateAppointmentStatus(id, payload) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const updateBody = {};
    if (payload.status) updateBody.status = payload.status;
    if (payload.slot_start) updateBody.slot_start = payload.slot_start;
    if (payload.slot_end) updateBody.slot_end = payload.slot_end;
    const { data, error } = await client
      .from('appointments')
      .update(updateBody)
      .eq('id', id)
      .select('id, status, slot_start, slot_end')
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('This slot was just taken, please pick another.');
      }
      throw new Error(error.message || 'Unable to update appointment.');
    }
    return { appointment: data };
  }

  return apiRequest(`/api/teleconsult/appointments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function toggleRecordSession(appointmentId, recordSession) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('appointments')
      .update({ record_session: Boolean(recordSession) })
      .eq('id', appointmentId)
      .select('id, record_session')
      .single();
    if (error) throw new Error(error.message || 'Unable to update recording preference.');
    return { ok: true, appointmentId, record_session: data.record_session };
  }

  return apiRequest(`/api/teleconsult/appointments/${encodeURIComponent(appointmentId)}/record-session`, {
    method: 'POST',
    body: { record_session: Boolean(recordSession) },
  });
}

export async function joinConsultation(appointmentId) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data, error } = await client.functions.invoke('join-consultation', {
      body: { appointment_id: String(appointmentId) },
    });
    if (error) {
      let msg = error.message || 'Unable to join consultation.';
      try {
        const ctxBody = await error.context?.json?.();
        if (ctxBody?.error) msg = ctxBody.error;
      } catch {}
      throw new Error(msg);
    }
    return {
      ...data,
      jitsiDomain: data?.jitsiDomain || getJitsiDomain(),
    };
  }

  const data = await apiRequest('/api/teleconsult/join-consultation', {
    method: 'POST',
    body: { appointment_id: Number(appointmentId) },
  });
  return {
    ...data,
    jitsiDomain: data?.jitsiDomain || getJitsiDomain(),
  };
}

export async function endConsultation(appointmentId) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data, error } = await client.functions.invoke('end-consultation', {
      body: { appointment_id: String(appointmentId) },
    });
    if (error) {
      let msg = error.message || 'Unable to complete consultation.';
      try {
        const ctxBody = await error.context?.json?.();
        if (ctxBody?.error) msg = ctxBody.error;
      } catch {}
      throw new Error(msg);
    }
    return data;
  }

  return apiRequest('/api/teleconsult/end-consultation', {
    method: 'POST',
    body: { appointment_id: Number(appointmentId) },
  });
}

export async function fetchConsultationNotes(appointmentId) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('consultation_notes')
      .select('id, appointment_id, diagnosis, notes, prescription, follow_up_date, updated_at')
      .eq('appointment_id', appointmentId)
      .maybeSingle();
    if (error) throw new Error(error.message || 'Failed loading consultation notes.');
    return { note: data || null };
  }
  return apiRequest(`/api/teleconsult/appointments/${encodeURIComponent(appointmentId)}/notes`);
}

export async function saveConsultationNotes(appointmentId, payload) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data: authData } = await client.auth.getUser();
    const { data, error } = await client
      .from('consultation_notes')
      .upsert(
        {
          appointment_id: String(appointmentId),
          diagnosis: payload.diagnosis || '',
          notes: payload.notes || '',
          prescription: payload.prescription || '',
          follow_up_date: payload.follow_up_date || null,
          created_by: authData?.user?.id,
        },
        { onConflict: 'appointment_id' }
      )
      .select('id, appointment_id, diagnosis, notes, prescription, follow_up_date, updated_at')
      .single();
    if (error) throw new Error(error.message || 'Unable to save notes.');
    return { note: data };
  }

  return apiRequest(`/api/teleconsult/appointments/${encodeURIComponent(appointmentId)}/notes`, {
    method: 'PUT',
    body: payload,
  });
}

export async function fetchPatientSummary(appointmentId) {
  return apiRequest(`/api/teleconsult/appointments/${encodeURIComponent(appointmentId)}/patient-summary`);
}

export async function fetchNotifications() {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('notifications')
      .select('id, user_id, title, body, appointment_id, is_read, created_at')
      .order('created_at', { ascending: false })
      .limit(30);
    if (error) throw new Error(error.message || 'Unable to load notifications.');
    const items = (data || []).map((n) => ({
      ...n,
      message: n.body,
    }));
    return {
      items,
      unreadCount: items.filter((i) => !i.is_read).length,
    };
  }
  return apiRequest('/api/notifications');
}

export async function markNotificationRead(id) {
  if (await hasActiveSupabaseSession()) {
    const client = getSupabaseClient();
    await client.from('notifications').update({ is_read: true }).eq('id', id);
    return { ok: true };
  }
  return apiRequest(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export function subscribeTeleconsultRealtime({ userId, onAppointmentChange, onNotification }) {
  const client = getSupabaseClient();
  if (!client || !isSupabaseConfigured() || !userId) {
    return () => {};
  }

  const channel = client
    .channel(`teleconsult-user-${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'appointments',
      },
      (payload) => {
        if (onAppointmentChange) onAppointmentChange(payload);
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => {
        if (onNotification && payload?.new) {
          onNotification({
            ...payload.new,
            message: payload.new.body,
          });
        }
      }
    )
    .subscribe();

  return () => {
    try {
      client.removeChannel(channel);
    } catch {}
  };
}
