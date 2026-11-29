import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, FileText, AlertCircle } from 'lucide-react';
import {
  endConsultation,
  fetchAppointmentById,
  fetchConsultationNotes,
  saveConsultationNotes,
} from './services/teleconsultApi';

/**
 * @param {{
 *   appointmentId: string | number;
 *   onNavigate?: (path: string) => void;
 *   onNotify?: (msg: string, tone?: 'success' | 'error') => void;
 * }} props
 */
export function PostCallNotes({ appointmentId, onNavigate, onNotify }) {
  const [appointment, setAppointment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [notes, setNotes] = useState('');
  const [prescription, setPrescription] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const [aptRes, notesRes] = await Promise.all([
          fetchAppointmentById(appointmentId),
          fetchConsultationNotes(appointmentId).catch(() => ({ note: null })),
        ]);
        if (!active) return;
        setAppointment(aptRes.appointment);
        if (notesRes?.note) {
          setDiagnosis(notesRes.note.diagnosis || '');
          setNotes(notesRes.note.notes || '');
          setPrescription(notesRes.note.prescription || '');
          setFollowUpDate(notesRes.note.follow_up_date || '');
        }
      } catch (err) {
        if (!active) return;
        setError(err?.message || 'Unable to load consultation summary.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [appointmentId]);

  const handleCompleteConsultation = async (e) => {
    e.preventDefault();
    setError('');
    if (!diagnosis.trim() && !notes.trim()) {
      setError('Please enter a diagnosis or clinical notes before marking the consultation completed.');
      return;
    }

    setSubmitting(true);
    try {
      await saveConsultationNotes(appointmentId, {
        diagnosis: diagnosis.trim(),
        notes: notes.trim(),
        prescription: prescription.trim(),
        follow_up_date: followUpDate || null,
      });
      await endConsultation(appointmentId);
      if (onNotify) onNotify('Consultation notes saved and appointment marked Completed.', 'success');
      if (onNavigate) onNavigate('/doctor/queue');
    } catch (err) {
      const msg = err?.message || 'Unable to complete consultation.';
      setError(msg);
      if (onNotify) onNotify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto py-8 px-4 space-y-4 animate-pulse">
        <div className="h-7 w-60 bg-slate-200 dark:bg-slate-800 rounded" />
        <div className="h-72 bg-slate-100 dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate && onNavigate('/doctor/queue')}
          className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Queue</span>
        </button>
        {appointment && (
          <span className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400">
            {appointment.appointment_ref} · {appointment.patient_name}
          </span>
        )}
      </div>

      <form
        onSubmit={handleCompleteConsultation}
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 shadow-xs space-y-4"
      >
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <span>Post-Call Clinical Notes &amp; Completion</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Save diagnosis, clinical notes, prescription, and follow-up date to finalize and mark the consultation completed.
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Diagnosis
          </label>
          <input
            required
            value={diagnosis}
            onChange={(e) => setDiagnosis(e.target.value)}
            placeholder="Primary diagnosis or impression..."
            className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Consultation Notes
          </label>
          <textarea
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Summary of clinical findings, counseling, and instructions..."
            className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Prescription / Medications
          </label>
          <textarea
            rows={3}
            value={prescription}
            onChange={(e) => setPrescription(e.target.value)}
            placeholder="e.g., Amoxicillin 500mg — 1 tablet twice daily for 5 days"
            className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Follow-up Date (Optional)
          </label>
          <input
            type="date"
            value={followUpDate}
            onChange={(e) => setFollowUpDate(e.target.value)}
            className="w-full sm:w-64 px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl text-sm"
          />
        </div>

        <div className="flex flex-col sm:flex-row justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onNavigate && onNavigate('/doctor/queue')}
            className="px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{submitting ? 'Completing Consultation...' : 'Save Notes & Mark Completed'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
