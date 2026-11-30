import React, { Component, useCallback, useEffect, useRef, useState } from 'react';
import { JitsiMeeting } from '@jitsi/react-sdk';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';
import {
  fetchConsultationNotes,
  fetchPatientSummary,
  joinConsultation,
  saveConsultationNotes,
  toggleRecordSession,
} from './services/teleconsultApi';

const ALLOWED_TOOLBAR_BUTTONS = [
  'microphone',
  'camera',
  'chat',
  'hangup',
  'tileview',
  'settings',
];

class CallRoomErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'Unable to load the video consultation room.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[60vh] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 rounded-2xl p-6 max-w-md w-full text-center space-y-3 shadow-xs">
            <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
            <h2 className="font-bold text-base text-slate-900 dark:text-slate-100">
              Call Room Unavailable
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">{this.state.message}</p>
            <button
              type="button"
              onClick={this.props.onExit}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold"
            >
              Back to My Appointments
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function CallRoomInner({ appointmentId, userRole = 'patient', onNavigate, onNotify }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [joinError, setJoinError] = useState('');
  const [reconnecting, setReconnecting] = useState(false);
  const [rejoinNonce, setRejoinNonce] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);

  // Doctor clinical summary & autosaving notes state
  const [patientSummary, setPatientSummary] = useState(null);
  const [diagnosis, setDiagnosis] = useState('');
  const [notesBody, setNotesBody] = useState('');
  const [saveState, setSaveState] = useState('idle'); // idle | saving | saved | error
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);

  const jitsiApiRef = useRef(null);
  const exitHandledRef = useRef(false);
  const autosaveTimerRef = useRef(null);
  const dirtyRef = useRef(false);

  const disposeJitsi = useCallback(() => {
    if (jitsiApiRef.current) {
      try {
        jitsiApiRef.current.dispose();
      } catch {}
      jitsiApiRef.current = null;
    }
  }, []);

  const handleLeaveDestination = useCallback(() => {
    if (exitHandledRef.current) return;
    exitHandledRef.current = true;
    disposeJitsi();
    if (onNavigate) {
      if (userRole === 'doctor') {
        onNavigate(`/appointments/${appointmentId}/notes`);
      } else {
        onNavigate('/appointments');
      }
    }
  }, [appointmentId, disposeJitsi, onNavigate, userRole]);

  const initiateJoin = useCallback(async () => {
    setLoading(true);
    setJoinError('');
    setReconnecting(false);
    try {
      const data = await joinConsultation(appointmentId);
      setSession(data);
      if (data?.recordSession !== undefined) {
        setIsRecording(Boolean(data.recordSession));
      }
    } catch (err) {
      setJoinError(err?.message || 'You cannot join this consultation right now.');
    } finally {
      setLoading(false);
    }
  }, [appointmentId]);

  useEffect(() => {
    exitHandledRef.current = false;
    initiateJoin();
    return () => {
      disposeJitsi();
    };
  }, [initiateJoin, rejoinNonce, disposeJitsi]);

  // Network drop detection for reconnecting banner
  useEffect(() => {
    const onOffline = () => setReconnecting(true);
    const onOnline = () => setReconnecting(false);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Load patient clinical summary & existing notes when doctor joins
  useEffect(() => {
    if (!session || session.role !== 'doctor') return;
    fetchPatientSummary(appointmentId)
      .then((res) => setPatientSummary(res.summary || null))
      .catch(() => {});

    fetchConsultationNotes(appointmentId)
      .then((res) => {
        if (res?.note) {
          setDiagnosis(res.note.diagnosis || '');
          setNotesBody(res.note.notes || '');
        }
      })
      .catch(() => {});
  }, [session, appointmentId]);

  // Debounced autosave for doctor clinical notes during the call
  useEffect(() => {
    if (!session || session.role !== 'doctor' || !dirtyRef.current) return undefined;
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);

    setSaveState('saving');
    autosaveTimerRef.current = setTimeout(async () => {
      try {
        await saveConsultationNotes(appointmentId, {
          diagnosis,
          notes: notesBody,
        });
        dirtyRef.current = false;
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 1200);

    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    };
  }, [diagnosis, notesBody, session, appointmentId]);

  const handleApiReady = useCallback(
    (externalApi) => {
      jitsiApiRef.current = externalApi;

      externalApi.addListener('videoConferenceJoined', () => {
        setReconnecting(false);
      });
      externalApi.addListener('videoConferenceLeft', () => {
        handleLeaveDestination();
      });
      externalApi.addListener('readyToClose', () => {
        handleLeaveDestination();
      });
      externalApi.addListener('connectionFailed', () => {
        setReconnecting(true);
      });
      externalApi.addListener('suspendDetected', () => {
        setReconnecting(true);
      });
    },
    [handleLeaveDestination]
  );

  const handleManualRejoin = () => {
    disposeJitsi();
    setRejoinNonce((n) => n + 1);
  };

  if (loading) {
    return (
      <div className="h-[calc(100dvh-5rem)] flex flex-col items-center justify-center p-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="w-10 h-10 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Verifying consultation access and preparing room...
        </p>
      </div>
    );
  }

  if (joinError || !session) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-800 max-w-md w-full p-6 text-center space-y-4 shadow-xs">
          <AlertCircle className="w-9 h-9 text-rose-500 mx-auto" />
          <div className="space-y-1">
            <h2 className="font-bold text-base text-slate-900 dark:text-slate-100">
              Unable to Enter Call Room
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {joinError || 'Access denied or consultation window is closed.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate && onNavigate(userRole === 'doctor' ? '/doctor/queue' : '/appointments')}
              className="px-4 py-2 bg-slate-900 dark:bg-slate-800 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={initiateJoin}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isDoctor = session.role === 'doctor';
  const isAudioOnly = session.consultationType === 'audio';

  const clinicalDrawerContent = (
    <div className="flex flex-col h-full gap-4 overflow-y-auto p-4 text-xs">
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
        <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
          Clinical Summary &amp; Notes
        </h3>
        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          {saveState === 'saving'
            ? 'Saving...'
            : saveState === 'saved'
            ? 'Saved'
            : saveState === 'error'
            ? 'Save error'
            : 'Autosave ready'}
        </span>
      </div>

      {patientSummary ? (
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-900 dark:text-slate-100">{patientSummary.full_name}</span>
            <span className="font-mono text-slate-500 dark:text-slate-400">
              {patientSummary.age !== null ? `${patientSummary.age}y` : 'Age N/A'} · {patientSummary.gender || '—'} · {patientSummary.blood_group || '—'}
            </span>
          </div>

          <div>
            <span className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">Allergies</span>
            <p className="text-slate-700 dark:text-slate-200 mt-0.5">
              {(patientSummary.allergies || []).length > 0
                ? patientSummary.allergies.map((a) => `${a.allergen} (${a.severity})`).join(', ')
                : 'No known allergies recorded'}
            </p>
          </div>

          <div>
            <span className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">Medical History</span>
            <p className="text-slate-700 dark:text-slate-200 mt-0.5">
              {(patientSummary.history || []).length > 0
                ? patientSummary.history.slice(0, 4).map((h) => h.condition_name).join(', ')
                : 'No chronic conditions listed'}
            </p>
          </div>
        </div>
      ) : (
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 text-slate-500 dark:text-slate-400 animate-pulse">
          Loading patient clinical summary...
        </div>
      )}

      <div className="space-y-2 flex-1 flex flex-col">
        <div>
          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Working Diagnosis
          </label>
          <input
            value={diagnosis}
            onChange={(e) => {
              dirtyRef.current = true;
              setDiagnosis(e.target.value);
            }}
            placeholder="Primary assessment..."
            className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
          />
        </div>
        <div className="flex-1 flex flex-col">
          <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Live Consultation Notes (Autosaved)
          </label>
          <textarea
            rows={7}
            value={notesBody}
            onChange={(e) => {
              dirtyRef.current = true;
              setNotesBody(e.target.value);
            }}
            placeholder="Document symptoms, clinical guidance, and next steps..."
            className="w-full flex-1 px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-xl resize-none"
          />
        </div>
      </div>

      <button
        type="button"
        onClick={async () => {
          setSaveState('saving');
          try {
            await saveConsultationNotes(appointmentId, { diagnosis, notes: notesBody });
            dirtyRef.current = false;
            setSaveState('saved');
            if (onNotify) onNotify('Consultation notes saved.', 'success');
          } catch {
            setSaveState('error');
          }
        }}
        className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold inline-flex items-center justify-center gap-1.5"
      >
        <CheckCircle2 className="w-3.5 h-3.5" /> Save Notes Now
      </button>
    </div>
  );

  return (
    <div className="h-[calc(100dvh-5.5rem)] min-h-[460px] flex flex-col gap-2 overflow-hidden">
      {/* Compact Call Header Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={handleLeaveDestination}
            className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold inline-flex items-center gap-1 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isDoctor ? 'End & Notes' : 'Leave'}</span>
          </button>
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
            {isAudioOnly ? 'Audio Teleconsultation' : 'Video Teleconsultation'} · {session.displayName}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={recordingBusy}
            onClick={async () => {
              setRecordingBusy(true);
              const nextState = !isRecording;
              try {
                await toggleRecordSession(appointmentId, nextState);
                setIsRecording(nextState);
                if (onNotify) {
                  onNotify(
                    nextState
                      ? 'Session recording enabled. Meeting video will be saved to server storage on completion.'
                      : 'Session recording disabled.',
                    'info'
                  );
                }
              } catch (err) {
                if (onNotify) onNotify(err?.message || 'Failed to toggle session recording.', 'error');
              } finally {
                setRecordingBusy(false);
              }
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              isRecording
                ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
            }`}
            title="Toggle server-side session recording to save video on completion"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isRecording ? 'bg-white animate-ping' : 'bg-rose-500'
              }`}
            />
            <span>{isRecording ? 'Recording Session' : 'Record Session'}</span>
          </button>

          {isDoctor && (
            <button
              type="button"
              onClick={() => setMobilePanelOpen((o) => !o)}
              className="lg:hidden px-2.5 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1"
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Notes</span>
            </button>
          )}
        </div>
      </div>

      {/* Reconnecting Banner */}
      {reconnecting && (
        <div className="bg-amber-50 dark:bg-amber-950/70 border border-amber-200 dark:border-amber-800 rounded-xl px-3.5 py-2 flex items-center justify-between gap-3 shrink-0 text-xs">
          <span className="font-semibold text-amber-900 dark:text-amber-200 inline-flex items-center gap-1.5">
            <WifiOff className="w-4 h-4" /> Connection interrupted. Reconnecting...
          </span>
          <button
            type="button"
            onClick={handleManualRejoin}
            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" /> Rejoin
          </button>
        </div>
      )}

      {/* Main Call Stage + Optional Doctor Side Panel */}
      <div className="flex-1 min-h-0 flex gap-3 overflow-hidden relative">
        <div className="flex-1 min-w-0 h-full bg-slate-950 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800">
          <JitsiMeeting
            key={`${session.roomName}-${rejoinNonce}`}
            domain={session.jitsiDomain}
            roomName={session.roomName}
            userInfo={{ displayName: session.displayName }}
            configOverwrite={{
              startWithAudioMuted: false,
              startWithVideoMuted: isAudioOnly,
              prejoinPageEnabled: false,
              disableDeepLinking: true,
              toolbarButtons: ALLOWED_TOOLBAR_BUTTONS,
            }}
            interfaceConfigOverwrite={{
              TOOLBAR_BUTTONS: ALLOWED_TOOLBAR_BUTTONS,
              SHOW_JITSI_WATERMARK: false,
            }}
            onApiReady={handleApiReady}
            getIFrameRef={(iframeRef) => {
              iframeRef.style.height = '100%';
              iframeRef.style.width = '100%';
              iframeRef.style.border = '0';
            }}
          />
        </div>

        {/* Desktop Doctor Side Panel */}
        {isDoctor && (
          <aside className="hidden lg:flex flex-col w-80 xl:w-96 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shrink-0">
            {clinicalDrawerContent}
          </aside>
        )}

        {/* Mobile Doctor Bottom Sheet */}
        {isDoctor && mobilePanelOpen && (
          <div className="lg:hidden fixed inset-x-0 bottom-0 z-50 h-[70dvh] bg-white dark:bg-slate-900 rounded-t-2xl border-t border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col">
            <div className="flex items-center justify-end px-4 pt-2">
              <button
                type="button"
                onClick={() => setMobilePanelOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-700 dark:text-slate-400"
                aria-label="Close Clinical Drawer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">{clinicalDrawerContent}</div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * @param {{
 *   appointmentId: string | number;
 *   userRole?: string;
 *   onNavigate?: (path: string) => void;
 *   onNotify?: (msg: string, tone?: 'success' | 'error') => void;
 * }} props
 */
export function CallRoom(props) {
  return (
    <CallRoomErrorBoundary
      onExit={() =>
        props.onNavigate &&
        props.onNavigate(props.userRole === 'doctor' ? '/doctor/queue' : '/appointments')
      }
    >
      <CallRoomInner {...props} />
    </CallRoomErrorBoundary>
  );
}
