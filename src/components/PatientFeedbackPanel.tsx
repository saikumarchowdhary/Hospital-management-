import React, { useEffect, useState } from 'react';
import { Star, MessageSquare, Send, CheckCircle2, AlertCircle, Calendar, User, Clock } from 'lucide-react';
import { useTheme } from '../lib/theme';
import { apiRequest } from '../lib/api';

interface AppointmentItem {
  id: number;
  doctor_name?: string;
  department_name?: string;
  appointment_date: string;
  appointment_time?: string;
  status: string;
  doctor_id?: number;
}

interface FeedbackItem {
  id: number;
  rating: number;
  comment: string;
  doctor_name?: string;
  created_at: string;
}

interface Props {
  userRole: string;
}

export const PatientFeedbackPanel: React.FC<Props> = ({ userRole }) => {
  const { isDark } = useTheme();
  const [rating, setRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [comment, setComment] = useState<string>('');
  const [selectedAppointmentId, setSelectedAppointmentId] = useState<string>('');
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [feedbackList, setFeedbackList] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [apptData, fbData] = await Promise.all([
        apiRequest<{ appointments: AppointmentItem[] }>('/api/appointments'),
        apiRequest<{ feedback: FeedbackItem[] }>('/api/feedback')
      ]);

      const pastAppts = (apptData.appointments || []).filter(
        (a) => ['Completed', 'Confirmed'].includes(a.status) || a.appointment_date <= new Date().toISOString().slice(0, 10)
      );
      setAppointments(pastAppts);
      setFeedbackList(fbData.feedback || []);
    } catch (err: any) {
      setError(err.message || 'Failed to load feedback or appointments.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleAppointmentChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const apptId = e.target.value;
    setSelectedAppointmentId(apptId);
    if (apptId) {
      const found = appointments.find((a) => String(a.id) === apptId);
      if (found && found.doctor_id) {
        setSelectedDoctorId(String(found.doctor_id));
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comment.trim()) {
      setError('Please provide feedback comments.');
      return;
    }
    if (comment.length > 1000) {
      setError('Comment exceeds 1000 character limit.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      await apiRequest('/api/feedback', {
        method: 'POST',
        body: {
          rating,
          comment: comment.trim(),
          doctor_id: selectedDoctorId ? Number(selectedDoctorId) : null,
          appointment_id: selectedAppointmentId ? Number(selectedAppointmentId) : null
        }
      });

      setSuccess('Thank you! Your feedback has been submitted successfully.');
      setComment('');
      setSelectedAppointmentId('');
      setSelectedDoctorId('');
      setRating(5);
      fetchData();
    } catch (err: any) {
      setError(err.message || 'Error submitting feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-8 animate-fadeIn">
      <div className="flex items-center justify-between border-b pb-4 dark:border-slate-800">
        <div>
          <h2 className={`text-2xl font-bold flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
            <MessageSquare className="w-7 h-7 text-emerald-500" />
            Patient Visit Feedback
          </h2>
          <p className={`text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            Share your experience and rate your recent visits or consultations to help us improve our care quality.
          </p>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 flex items-center gap-3 text-red-700 dark:text-red-300">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span className="text-sm font-medium">{error}</span>
        </div>
      )}

      {success && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-3 text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span className="text-sm font-medium">{success}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        {/* Feedback Submission Form */}
        <div className={`md:col-span-2 p-6 rounded-2xl border shadow-sm ${isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
          <h3 className="text-lg font-semibold mb-4">Submit New Feedback</h3>
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Recent Visit / Consultation Selector */}
            {appointments.length > 0 && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider mb-2 opacity-80">
                  Select Recent Visit / Consultation (Optional)
                </label>
                <select
                  value={selectedAppointmentId}
                  onChange={handleAppointmentChange}
                  className={`w-full p-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                    isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                >
                  <option value="">-- General Feedback or Select Visit --</option>
                  {appointments.map((appt) => (
                    <option key={appt.id} value={appt.id}>
                      {appt.appointment_date} {appt.appointment_time ? `at ${appt.appointment_time}` : ''} - Dr. {appt.doctor_name || 'Doctor'} ({appt.department_name || 'General'})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Star Rating Selector */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider mb-2 opacity-80">
                Rating (1 to 5 Stars) *
              </label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    className="p-1 focus:outline-none transition-transform hover:scale-110"
                  >
                    <Star
                      className={`w-8 h-8 ${
                        (hoverRating || rating) >= star
                          ? 'fill-amber-400 text-amber-400'
                          : isDark
                          ? 'text-slate-700'
                          : 'text-slate-300'
                      }`}
                    />
                  </button>
                ))}
                <span className="ml-3 font-semibold text-lg text-amber-500">
                  {rating} / 5
                </span>
              </div>
            </div>

            {/* Comment Textarea */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider mb-2 opacity-80">
                Your Comments & Suggestions *
              </label>
              <textarea
                rows={4}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={1000}
                placeholder="Describe your consultation experience, waiting time, doctor's communication, or care quality..."
                className={`w-full p-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  isDark ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400'
                }`}
                required
              />
              <div className="flex justify-between items-center mt-1 text-xs opacity-60">
                <span>Required field</span>
                <span>{comment.length} / 1000 characters</span>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition-all disabled:opacity-50"
            >
              {submitting ? (
                <span className="animate-spin rounded-full h-5 w-5 border-b-2 border-white" />
              ) : (
                <>
                  <Send className="w-5 h-5" />
                  Submit Feedback
                </>
              )}
            </button>
          </form>
        </div>

        {/* Info & Guidelines Sidebar */}
        <div className={`p-6 rounded-2xl border shadow-sm space-y-6 ${isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <Calendar className="w-5 h-5 text-emerald-500" />
            Feedback Policy
          </h3>
          <ul className="space-y-3 text-sm opacity-80 list-disc list-inside">
            <li>Feedback is reviewed directly by department heads and quality assurance.</li>
            <li>All ratings remain strictly confidential and HIPAA-compliant.</li>
            <li>You can rate any past or recent completed consultation.</li>
          </ul>

          <div className={`p-4 rounded-xl border ${isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
            <h4 className="font-medium text-sm mb-1">Need Urgent Help?</h4>
            <p className="text-xs opacity-70">
              For immediate medical assistance or emergencies, please contact front desk or emergency ward directly.
            </p>
          </div>
        </div>
      </div>

      {/* Submitted Feedback History */}
      <div className={`p-6 rounded-2xl border shadow-sm ${isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
        <h3 className="text-lg font-semibold mb-4">Your Feedback History</h3>
        {loading ? (
          <div className="text-center py-8 opacity-60">Loading feedback history...</div>
        ) : feedbackList.length === 0 ? (
          <div className="text-center py-8 opacity-60">You have not submitted any feedback yet.</div>
        ) : (
          <div className="space-y-4">
            {feedbackList.map((item) => (
              <div
                key={item.id}
                className={`p-4 rounded-xl border flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 ${
                  isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <div className="flex items-center">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star
                          key={s}
                          className={`w-4 h-4 ${
                            item.rating >= s ? 'fill-amber-400 text-amber-400' : 'text-slate-400'
                          }`}
                        />
                      ))}
                    </div>
                    <span className="font-semibold text-sm">{item.rating} / 5</span>
                    {item.doctor_name && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 font-medium">
                        Dr. {item.doctor_name}
                      </span>
                    )}
                  </div>
                  <p className="text-sm opacity-95">{item.comment}</p>
                </div>
                <div className="text-xs opacity-60 flex items-center gap-1 shrink-0">
                  <Clock className="w-3.5 h-3.5" />
                  {new Date(item.created_at).toLocaleDateString(undefined, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric'
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
