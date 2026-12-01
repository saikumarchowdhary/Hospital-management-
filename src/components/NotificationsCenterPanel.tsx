import React, { useEffect, useMemo, useState } from 'react';
import { Bell, CheckCheck, Calendar, Pill, FlaskConical, CreditCard, ArrowRight, Check } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface NotificationsCenterPanelProps {
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  onNavigateTab?: (tab: string) => void;
  onNavigatePath?: (path: string) => void;
  refreshSignal?: number;
}

type CategoryFilter = 'all' | 'appointments' | 'prescriptions' | 'labs' | 'billing';

function classifyNotification(item: any): CategoryFilter {
  const hay = `${item.category || ''} ${item.title || ''} ${item.message || ''}`.toLowerCase();
  if (hay.includes('appointment') || hay.includes('teleconsult') || hay.includes('check-in') || hay.includes('token')) {
    return 'appointments';
  }
  if (hay.includes('prescription') || hay.includes('medicine') || hay.includes('pharmacy') || hay.includes('refill')) {
    return 'prescriptions';
  }
  if (hay.includes('lab') || hay.includes('radiology') || hay.includes('specimen') || hay.includes('report')) {
    return 'labs';
  }
  if (hay.includes('bill') || hay.includes('payment') || hay.includes('invoice') || hay.includes('receipt')) {
    return 'billing';
  }
  return 'all';
}

export const NotificationsCenterPanel: React.FC<NotificationsCenterPanelProps> = ({
  onNotify,
  onNavigateTab,
  onNavigatePath,
  refreshSignal = 0,
}) => {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<CategoryFilter>('all');

  const loadNotifications = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ notifications?: any[]; items?: any[] }>('/api/notifications');
      const list = Array.isArray(res.notifications)
        ? res.notifications
        : Array.isArray(res.items)
        ? res.items
        : [];
      setItems(list);
    } catch (err: any) {
      onNotify(err.message || 'Could not load notifications.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNotifications();
  }, [refreshSignal]);

  const unreadCount = useMemo(() => items.filter((n) => !n.is_read).length, [items]);

  const filtered = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((n) => classifyNotification(n) === filter);
  }, [items, filter]);

  const markRead = async (id: number) => {
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'POST', body: {} });
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    } catch (err: any) {
      onNotify(err.message || 'Failed to mark notification read.', 'error');
    }
  };

  const markAllRead = async () => {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST', body: {} });
      setItems((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      onNotify('All notifications marked as read.', 'success');
    } catch (err: any) {
      onNotify(err.message || 'Failed to clear notifications.', 'error');
    }
  };

  const filterTabs: Array<{ id: CategoryFilter; label: string; icon: any }> = [
    { id: 'all', label: 'All Alerts', icon: Bell },
    { id: 'appointments', label: 'Appointments', icon: Calendar },
    { id: 'prescriptions', label: 'Prescriptions', icon: Pill },
    { id: 'labs', label: 'Lab & Radiology', icon: FlaskConical },
    { id: 'billing', label: 'Billing & Payments', icon: CreditCard },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Notifications &amp; Clinical Alerts</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Real-time appointment reminders, prescription updates, diagnostic report releases, and billing notifications.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
            {unreadCount} Unread
          </span>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <CheckCheck className="w-4 h-4" />
              <span>Mark All Read</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 p-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex items-center gap-2 overflow-x-auto">
        {filterTabs.map((tab) => {
          const Icon = tab.icon;
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs divide-y divide-slate-100 dark:divide-slate-800">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">Loading notifications...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No notifications in this category yet.
          </div>
        ) : (
          filtered.map((n) => {
            const cat = classifyNotification(n);
            return (
              <div
                key={n.id}
                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                  !n.is_read ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {!n.is_read && <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />}
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100">{n.title}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-semibold uppercase">
                      {cat === 'all' ? (n.category || 'system') : cat}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                      {String(n.created_at || '').slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{n.message}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {typeof n.link === 'string' && n.link.startsWith('/') && onNavigatePath && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!n.is_read) markRead(n.id);
                        onNavigatePath(n.link);
                      }}
                      className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <span>Open</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                  {cat === 'billing' && onNavigateTab && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('billing')}
                      className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold"
                    >
                      View Bills
                    </button>
                  )}
                  {!n.is_read && (
                    <button
                      type="button"
                      onClick={() => markRead(n.id)}
                      className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" />
                      <span>Mark Read</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
