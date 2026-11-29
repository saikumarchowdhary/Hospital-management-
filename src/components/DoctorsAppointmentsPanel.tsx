import React, { useEffect, useMemo, useState } from 'react';
import { UserCheck, Plus, Video, Phone } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { BookingForm } from '../features/teleconsult/BookingForm';
import { MyAppointments } from '../features/teleconsult/MyAppointments';

interface Props {
  mode: 'doctors' | 'appointments';
  searchQuery: string;
  userRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal: number;
  onNavigate?: (path: string) => void;
}

export const DoctorsAppointmentsPanel: React.FC<Props> = ({
  mode,
  searchQuery,
  userRole,
  onNotify,
  refreshSignal,
  onNavigate,
}) => {
  const [doctors, setDoctors] = useState<any[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [hasConsent, setHasConsent] = useState(false);
  const [showBookForm, setShowBookForm] = useState(false);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const [localRefresh, setLocalRefresh] = useState(0);

  const loadDirectory = async () => {
    try {
      const [docsRes, tcRes] = await Promise.all([
        apiRequest('/api/teleconsult/doctors').catch(() => apiRequest('/api/doctors')),
        apiRequest('/api/teleconsult/appointments').catch(() => ({ hasConsent: false })),
      ]);
      setDoctors(docsRes.doctors || []);
      setHasConsent(Boolean(tcRes?.hasConsent));
      if (userRole !== 'patient') {
        const patRes = await apiRequest('/api/patients').catch(() => ({ patients: [] }));
        setPatients(patRes.patients || []);
      }
    } catch (e: any) {
      onNotify(e.message || 'Failed loading schedule data', 'error');
    }
  };

  useEffect(() => {
    loadDirectory();
  }, [userRole, refreshSignal, localRefresh]);

  const filteredDoctors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return doctors;
    return doctors.filter((d) =>
      [d.full_name, d.specialty_name, d.department_name, d.branch_name, d.availability_status]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [doctors, searchQuery]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {mode === 'doctors' ? 'Doctors Directory & Availability' : 'Appointments & Teleconsultation'}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {mode === 'doctors'
              ? 'Browse verified specialists, fees, and Audio/Video teleconsultation availability.'
              : 'Book In-Person, Audio, or Video consultations, manage upcoming slots, and join live calls.'}
          </p>
        </div>

        {mode === 'appointments' && ['admin', 'receptionist', 'patient', 'doctor'].includes(userRole) && (
          <button
            type="button"
            onClick={() => {
              setSelectedDoctorId('');
              setShowBookForm((v) => !v);
            }}
            className="flex items-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-xl text-xs font-semibold shadow-sm self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>{showBookForm ? 'Hide Booking Form' : 'Book Consultation'}</span>
          </button>
        )}
      </div>

      {mode === 'doctors' ? (
        filteredDoctors.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {doctors.length === 0
              ? 'No verified doctors are registered yet. Doctors will appear here once verified and scheduled by Hospital Administration.'
              : 'No doctors match your current search filter.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredDoctors.map((doc) => (
              <div
                key={doc.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs flex flex-col justify-between space-y-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl">
                      <UserCheck className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      {doc.availability_status || 'Available'}
                    </span>
                  </div>
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base mt-3">{doc.full_name}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {doc.specialty_name} · {doc.department_name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {doc.branch_name} · {doc.qualification} · {doc.experience_years} yrs exp
                  </p>
                  <div className="flex flex-wrap items-center gap-3 mt-3 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                    <span>In-Person ${doc.fee_in_person ?? doc.consultation_fee}</span>
                    {Boolean(doc.offers_audio) && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3 h-3 text-blue-600 dark:text-blue-400" /> Audio ${doc.fee_audio ?? 40}
                      </span>
                    )}
                    {Boolean(doc.offers_video) && (
                      <span className="inline-flex items-center gap-1">
                        <Video className="w-3 h-3 text-emerald-600 dark:text-emerald-400" /> Video ${doc.fee_video ?? 60}
                      </span>
                    )}
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    From ${Math.min(Number(doc.fee_in_person ?? doc.consultation_fee ?? 50), Number(doc.fee_audio ?? 999), Number(doc.fee_video ?? 999))}
                  </span>
                  {userRole !== 'doctor' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDoctorId(String(doc.id));
                        setShowBookForm(true);
                        if (onNavigate) onNavigate('/appointments');
                      }}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg"
                    >
                      Book Consultation
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-6">
          {showBookForm && (
            <BookingForm
              userRole={userRole}
              patients={patients}
              hasConsent={hasConsent}
              initialDoctorId={selectedDoctorId}
              onBooked={() => {
                setShowBookForm(false);
                setHasConsent(true);
                setLocalRefresh((r) => r + 1);
              }}
              onNotify={onNotify}
              onCancel={() => setShowBookForm(false)}
            />
          )}

          <MyAppointments
            userRole={userRole}
            searchQuery={searchQuery}
            refreshSignal={refreshSignal + localRefresh}
            onNavigate={onNavigate}
            onNotify={onNotify}
          />
        </div>
      )}
    </div>
  );
};
