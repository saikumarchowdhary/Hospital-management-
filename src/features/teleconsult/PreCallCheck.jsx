import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Video,
  VideoOff,
  Mic,
  AlertCircle,
  RefreshCw,
  ArrowLeft,
  PhoneCall,
  CheckCircle2,
} from 'lucide-react';
import { fetchAppointmentById } from './services/teleconsultApi';
import { useJoinWindow } from './hooks/useJoinWindow';

function getMediaErrorDetails(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      title: 'Camera or Microphone Permission Blocked',
      message: 'Your browser blocked access to your microphone or camera for this consultation.',
      steps: [
        'Click the lock or camera icon in your browser address bar.',
        'Set Camera and Microphone permissions to "Allow" for this site.',
        'Click "Retry Device Check" below to reload your devices.',
      ],
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      title: 'No Microphone or Camera Found',
      message: 'No working audio or video input device was detected on your device.',
      steps: [
        'Check that your headset, microphone, or webcam is plugged in securely.',
        'Verify your device is enabled in system sound/camera settings.',
        'Click "Retry Device Check" once connected.',
      ],
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      title: 'Device Already In Use',
      message: 'Another application or browser tab is currently locking your camera or microphone.',
      steps: [
        'Close other video/call apps (Zoom, Teams, Meet, or extra browser tabs).',
        'Wait 2 seconds and click "Retry Device Check".',
      ],
    };
  }
  return {
    title: 'Unable to Access Media Devices',
    message: err?.message || 'An unexpected error occurred while initializing audio/video.',
    steps: [
      'Ensure you are visiting CareLine HMS over HTTPS.',
      'Check browser media permissions and click "Retry Device Check".',
    ],
  };
}

/**
 * @param {{
 *   appointmentId: string | number;
 *   userRole?: string;
 *   onNavigate?: (path: string) => void;
 * }} props
 */
export function PreCallCheck({ appointmentId, userRole = 'patient', onNavigate }) {
  const [appointment, setAppointment] = useState(null);
  const [serverNow, setServerNow] = useState(null);
  const [loadingApt, setLoadingApt] = useState(true);
  const [aptError, setAptError] = useState('');

  const [mediaStatus, setMediaStatus] = useState('checking'); // checking | ready | error
  const [mediaError, setMediaError] = useState(null);
  const [micLevel, setMicLevel] = useState(0);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const levelTimerRef = useRef(null);

  const stopMediaTracks = useCallback(() => {
    if (levelTimerRef.current) {
      clearInterval(levelTimerRef.current);
      levelTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const loadAppointment = useCallback(async () => {
    setLoadingApt(true);
    setAptError('');
    try {
      const res = await fetchAppointmentById(appointmentId);
      setAppointment(res.appointment);
      setServerNow(res.serverNow || null);
    } catch (err) {
      setAptError(err?.message || 'Unable to load consultation details.');
    } finally {
      setLoadingApt(false);
    }
  }, [appointmentId]);

  useEffect(() => {
    loadAppointment();
  }, [loadAppointment]);

  const isAudioOnly = String(appointment?.consultation_type || '').toLowerCase() === 'audio';

  const startDeviceCheck = useCallback(async () => {
    stopMediaTracks();
    if (!appointment) return;

    if (!navigator?.mediaDevices?.getUserMedia) {
      setMediaStatus('error');
      setMediaError({
        title: 'Browser Media API Unavailable',
        message: 'Camera and microphone access requires a modern browser over HTTPS.',
        steps: ['Open this page in Chrome, Safari, Firefox, or Edge over HTTPS.'],
      });
      return;
    }

    setMediaStatus('checking');
    setMediaError(null);
    try {
      const constraints = isAudioOnly
        ? { audio: true, video: false }
        : { audio: true, video: { facingMode: 'user' } };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      if (!isAudioOnly && videoRef.current) {
        videoRef.current.srcObject = stream;
      }

      // Live mic level meter using Web Audio API
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioContextCtor && stream.getAudioTracks().length > 0) {
        const ctx = new AudioContextCtor();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        levelTimerRef.current = setInterval(() => {
          try {
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) sum += data[i];
            const avg = sum / data.length;
            setMicLevel(Math.min(100, Math.round((avg / 90) * 100)));
          } catch {}
        }, 90);
      }

      setMediaStatus('ready');
    } catch (err) {
      setMediaStatus('error');
      setMediaError(getMediaErrorDetails(err));
    }
  }, [appointment, isAudioOnly, stopMediaTracks]);

  useEffect(() => {
    if (appointment) {
      startDeviceCheck();
    }
    return () => {
      stopMediaTracks();
    };
  }, [appointment, startDeviceCheck, stopMediaTracks]);

  const joinState = useJoinWindow(appointment, serverNow);

  const handleBack = () => {
    stopMediaTracks();
    if (onNavigate) {
      onNavigate(userRole === 'doctor' ? '/doctor/queue' : '/appointments');
    }
  };

  const handleProceedToCall = () => {
    stopMediaTracks();
    if (onNavigate) {
      onNavigate(`/appointments/${appointmentId}/call`);
    }
  };

  if (loadingApt) {
    return (
      <div className="max-w-2xl mx-auto py-8 px-4 space-y-4 animate-pulse">
        <div className="h-7 w-52 bg-slate-200 dark:bg-slate-800 rounded" />
        <div className="h-64 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl" />
      </div>
    );
  }

  if (aptError || !appointment) {
    return (
      <div className="max-w-lg mx-auto py-10 px-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-800 p-6 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
          <h2 className="font-bold text-base text-slate-900 dark:text-slate-100">
            {aptError || 'Consultation not found'}
          </h2>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={handleBack}
              className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold"
            >
              Back
            </button>
            <button
              type="button"
              onClick={loadAppointment}
              className="px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-5 px-2 sm:px-0">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleBack}
          className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back</span>
        </button>
        <span className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400">
          {appointment.appointment_ref} · {isAudioOnly ? 'Audio Consultation' : 'Video Consultation'}
        </span>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 shadow-xs space-y-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Pre-Call Audio &amp; Device Check</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {userRole === 'doctor' ? `Patient: ${appointment.patient_name}` : `Doctor: ${appointment.doctor_name}`} ·{' '}
            {appointment.department_name}
          </p>
        </div>

        {/* Camera preview (skipped for Audio calls) */}
        {isAudioOnly ? (
          <div className="p-6 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center text-center gap-2">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <VideoOff className="w-6 h-6" />
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-slate-100">Audio-Only Consultation</div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
              Camera check is skipped for audio teleconsultations. Speak into your microphone below to verify audio levels.
            </p>
          </div>
        ) : (
          <div className="relative rounded-2xl overflow-hidden bg-slate-950 aspect-video border border-slate-200 dark:border-slate-800 flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover scale-x-[-1] ${mediaStatus === 'ready' ? 'block' : 'hidden'}`}
            />
            {mediaStatus === 'checking' && (
              <div className="text-xs text-slate-300 flex items-center gap-2">
                <Video className="w-4 h-4 animate-pulse" /> Starting camera preview...
              </div>
            )}
            {mediaStatus === 'error' && (
              <div className="p-4 text-center text-xs text-slate-300">
                Camera preview unavailable
              </div>
            )}
          </div>
        )}

        {/* Microphone Level Meter */}
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
              <Mic className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Microphone Input Test</span>
            </span>
            <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              {mediaStatus === 'ready' ? `${micLevel}% level` : mediaStatus === 'checking' ? 'Testing...' : 'Unavailable'}
            </span>
          </div>
          <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-75 rounded-full ${
                micLevel > 15 ? 'bg-emerald-500' : 'bg-blue-500'
              }`}
              style={{ width: `${Math.max(4, micLevel)}%` }}
            />
          </div>
        </div>

        {/* Media Error Remediation Guidance */}
        {mediaStatus === 'error' && mediaError && (
          <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 space-y-2 text-xs">
            <div className="font-bold text-rose-900 dark:text-rose-200 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              <span>{mediaError.title}</span>
            </div>
            <p className="text-rose-800 dark:text-rose-300">{mediaError.message}</p>
            <ul className="list-disc pl-5 space-y-1 text-rose-700 dark:text-rose-300">
              {mediaError.steps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ul>
            <div className="pt-1">
              <button
                type="button"
                onClick={startDeviceCheck}
                className="px-3.5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry Device Check
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="text-xs text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5">
            {mediaStatus === 'ready' ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Devices ready. {joinState.statusText}.</span>
              </>
            ) : (
              <span>{joinState.statusText}</span>
            )}
          </div>

          <button
            type="button"
            disabled={!joinState.canJoin || mediaStatus === 'checking'}
            onClick={handleProceedToCall}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors tabular-nums"
          >
            <PhoneCall className="w-4 h-4" />
            <span>{joinState.canJoin ? 'Enter Call Room' : joinState.label}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
