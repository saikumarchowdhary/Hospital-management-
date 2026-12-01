import React, { useMemo, useState } from 'react';
import { Code, PlusCircle, MinusCircle, ArrowLeftRight, CheckCircle2, Filter } from 'lucide-react';

type DiffKind = 'added' | 'removed' | 'modified' | 'unchanged';

interface DiffEntry {
  key: string;
  hasBefore: boolean;
  hasAfter: boolean;
  beforeVal: unknown;
  afterVal: unknown;
  kind: DiffKind;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function flattenProperties(input: unknown, prefix = '', depth = 0): Record<string, unknown> {
  if (!isPlainObject(input)) {
    return prefix ? { [prefix]: input } : input === undefined || input === null ? {} : { value: input };
  }
  const keys = Object.keys(input);
  if (keys.length === 0) {
    return prefix ? { [prefix]: {} } : {};
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const path = prefix ? `${prefix}.${k}` : k;
    const v = input[k];
    if (isPlainObject(v) && Object.keys(v).length > 0 && depth < 4) {
      Object.assign(out, flattenProperties(v, path, depth + 1));
    } else {
      out[path] = v;
    }
  }
  return out;
}

function formatDiffValue(val: unknown): string {
  if (val === undefined) return '—';
  if (val === null) return 'null';
  if (typeof val === 'string') return val === '' ? '(empty string)' : val;
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export const AuditDiffViewer: React.FC<{ before: any; after: any }> = ({ before, after }) => {
  const [diffMode, setDiffMode] = useState<'visual' | 'raw'>('visual');
  const [changedOnly, setChangedOnly] = useState(false);

  const { entries, counts } = useMemo(() => {
    const flatBefore = flattenProperties(before);
    const flatAfter = flattenProperties(after);
    const allKeys = Array.from(new Set([...Object.keys(flatBefore), ...Object.keys(flatAfter)]));

    const list: DiffEntry[] = [];
    const tally = { added: 0, removed: 0, modified: 0, unchanged: 0 };

    for (const key of allKeys) {
      const hasBefore = Object.prototype.hasOwnProperty.call(flatBefore, key);
      const hasAfter = Object.prototype.hasOwnProperty.call(flatAfter, key);
      const beforeVal = hasBefore ? flatBefore[key] : undefined;
      const afterVal = hasAfter ? flatAfter[key] : undefined;

      let kind: DiffKind = 'unchanged';
      if (!hasBefore && hasAfter) {
        kind = 'added';
      } else if (hasBefore && !hasAfter) {
        kind = 'removed';
      } else if (JSON.stringify(beforeVal) !== JSON.stringify(afterVal)) {
        kind = 'modified';
      }

      tally[kind] += 1;
      list.push({ key, hasBefore, hasAfter, beforeVal, afterVal, kind });
    }

    // Surface changed properties (modified, added, removed) ahead of unchanged ones for transparency
    const rank: Record<DiffKind, number> = { modified: 0, added: 1, removed: 2, unchanged: 3 };
    list.sort((a, b) => rank[a.kind] - rank[b.kind]);

    return { entries: list, counts: tally };
  }, [before, after]);

  const visibleEntries = useMemo(
    () => (changedOnly ? entries.filter((e) => e.kind !== 'unchanged') : entries),
    [entries, changedOnly]
  );

  const changedTotal = counts.added + counts.removed + counts.modified;

  return (
    <div className="space-y-3" data-testid="audit-diff-viewer">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Side-by-Side Property Diff</span>
          <span className="bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-semibold px-2 py-0.5 rounded-full">
            {entries.length} properties
          </span>
          {counts.modified > 0 && (
            <span className="bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
              <ArrowLeftRight className="w-2.5 h-2.5" /> {counts.modified} modified
            </span>
          )}
          {counts.added > 0 && (
            <span className="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
              <PlusCircle className="w-2.5 h-2.5" /> {counts.added} added
            </span>
          )}
          {counts.removed > 0 && (
            <span className="bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
              <MinusCircle className="w-2.5 h-2.5" /> {counts.removed} removed
            </span>
          )}
          {counts.unchanged > 0 && (
            <span className="bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
              <CheckCircle2 className="w-2.5 h-2.5" /> {counts.unchanged} unchanged
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {diffMode === 'visual' && entries.length > 0 && (
            <button
              type="button"
              onClick={() => setChangedOnly((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                changedOnly
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Filter className="w-3 h-3" />
              <span>{changedOnly ? `Changes Only (${changedTotal})` : 'All Properties'}</span>
            </button>
          )}
          <div className="bg-slate-200 dark:bg-slate-800 p-0.5 rounded-lg flex items-center space-x-1 text-xs">
            <button
              type="button"
              onClick={() => setDiffMode('visual')}
              className={`px-2.5 py-1 rounded-md font-semibold ${diffMode === 'visual' ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300'}`}
            >
              Visual Property Diff
            </button>
            <button
              type="button"
              onClick={() => setDiffMode('raw')}
              className={`px-2.5 py-1 rounded-md font-semibold ${diffMode === 'raw' ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300'}`}
            >
              Raw JSON Split
            </button>
          </div>
        </div>
      </div>

      {diffMode === 'visual' ? (
        <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-white dark:bg-slate-900">
          <div className="grid grid-cols-2 bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <div className="p-2.5 border-r border-slate-200 dark:border-slate-700 flex items-center space-x-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500"></span>
              <span>Before State (Previous)</span>
            </div>
            <div className="p-2.5 flex items-center space-x-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
              <span>After State (Current / Result)</span>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono">
            {visibleEntries.length === 0 ? (
              <div className="p-4 text-center text-slate-400 dark:text-slate-500 italic font-sans">
                {entries.length === 0 ? 'No state properties recorded for this audit event.' : 'No changed properties — all properties match between Before and After.'}
              </div>
            ) : (
              visibleEntries.map((entry) => {
                const { key, hasBefore, hasAfter, beforeVal, afterVal, kind } = entry;

                let rowBg = 'bg-white dark:bg-slate-900';
                let beforeBox = 'text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-800/40';
                let afterBox = 'text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-800/40';
                let beforeBadge: React.ReactNode = null;
                let afterBadge: React.ReactNode = null;

                if (kind === 'modified') {
                  rowBg = 'bg-amber-50/35 dark:bg-amber-950/15';
                  beforeBox = 'text-rose-900 dark:text-rose-200 bg-rose-100/70 dark:bg-rose-950/45 border border-rose-200/80 dark:border-rose-800/60 font-semibold';
                  afterBox = 'text-emerald-900 dark:text-emerald-200 bg-emerald-100/70 dark:bg-emerald-950/45 border border-emerald-200/80 dark:border-emerald-800/60 font-semibold';
                  beforeBadge = (
                    <span className="text-[10px] bg-amber-200 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200 px-1.5 py-0.5 rounded font-sans font-semibold">
                      Modified (Before)
                    </span>
                  );
                  afterBadge = (
                    <span className="text-[10px] bg-emerald-200 dark:bg-emerald-900/70 text-emerald-900 dark:text-emerald-200 px-1.5 py-0.5 rounded font-sans font-semibold">
                      Modified (After)
                    </span>
                  );
                } else if (kind === 'added') {
                  rowBg = 'bg-emerald-50/30 dark:bg-emerald-950/15';
                  beforeBox = 'text-slate-400 dark:text-slate-500 italic border border-dashed border-slate-200 dark:border-slate-700';
                  afterBox = 'text-emerald-900 dark:text-emerald-200 bg-emerald-100/75 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 font-semibold';
                  afterBadge = (
                    <span className="text-[10px] bg-emerald-200 dark:bg-emerald-900/70 text-emerald-900 dark:text-emerald-200 px-1.5 py-0.5 rounded font-sans font-semibold">
                      + Added
                    </span>
                  );
                } else if (kind === 'removed') {
                  rowBg = 'bg-rose-50/30 dark:bg-rose-950/15';
                  beforeBox = 'text-rose-900 dark:text-rose-200 bg-rose-100/75 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 font-semibold line-through decoration-rose-400/70';
                  afterBox = 'text-slate-400 dark:text-slate-500 italic border border-dashed border-slate-200 dark:border-slate-700';
                  beforeBadge = (
                    <span className="text-[10px] bg-rose-200 dark:bg-rose-900/70 text-rose-900 dark:text-rose-200 px-1.5 py-0.5 rounded font-sans font-semibold">
                      - Removed
                    </span>
                  );
                } else {
                  afterBadge = (
                    <span className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded font-sans">
                      Unchanged
                    </span>
                  );
                }

                return (
                  <div key={key} className={`grid grid-cols-2 items-stretch ${rowBg} hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors`}>
                    <div className="p-2.5 border-r border-slate-200 dark:border-slate-700 break-all flex flex-col justify-between gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-200 font-sans">{key}</span>
                        {beforeBadge}
                      </div>
                      <pre className={`p-2 rounded-lg whitespace-pre-wrap break-words font-mono text-[11px] ${beforeBox}`}>
                        {hasBefore ? formatDiffValue(beforeVal) : '(not present)'}
                      </pre>
                    </div>
                    <div className="p-2.5 break-all flex flex-col justify-between gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-200 font-sans">{key}</span>
                        {afterBadge}
                      </div>
                      <pre className={`p-2 rounded-lg whitespace-pre-wrap break-words font-mono text-[11px] ${afterBox}`}>
                        {hasAfter ? formatDiffValue(afterVal) : '(removed)'}
                      </pre>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <div className="text-xs font-bold text-amber-800 dark:text-amber-300 mb-1 flex items-center gap-1">
              <Code className="w-3.5 h-3.5" /> Before State (Raw JSON)
            </div>
            <pre className="bg-slate-950 text-amber-300 p-3 rounded-lg text-xs font-mono overflow-x-auto max-h-80">
              {JSON.stringify(before, null, 2)}
            </pre>
          </div>
          <div>
            <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300 mb-1 flex items-center gap-1">
              <Code className="w-3.5 h-3.5" /> After State (Raw JSON)
            </div>
            <pre className="bg-slate-950 text-emerald-400 p-3 rounded-lg text-xs font-mono overflow-x-auto max-h-80">
              {JSON.stringify(after, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
