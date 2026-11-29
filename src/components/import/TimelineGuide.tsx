'use client';

import { ChevronDown, ChevronUp, Smartphone } from 'lucide-react';
import { useState } from 'react';

export function TimelineGuide() {
  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<'android' | 'ios'>('android');

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-slate-300 transition hover:text-white"
      >
        <span className="flex items-center gap-2">
          <Smartphone className="h-3.5 w-3.5 text-sky-400" />
          How to export Google Maps Timeline.json in 3 taps
        </span>
        {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>

      {open && (
        <div className="border-t border-slate-800 px-3.5 pb-3.5 pt-2.5 text-xs text-slate-300">
          <div className="mb-2.5 inline-flex rounded-lg bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => setPlatform('android')}
              className={`rounded-md px-3 py-1 font-medium transition ${
                platform === 'android'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Android
            </button>
            <button
              type="button"
              onClick={() => setPlatform('ios')}
              className={`rounded-md px-3 py-1 font-medium transition ${
                platform === 'ios'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              iPhone (iOS)
            </button>
          </div>

          {platform === 'android' ? (
            <ol className="list-decimal space-y-1 pl-4 text-slate-400">
              <li>
                Open your phone&apos;s system <strong className="text-slate-200">Settings</strong>{' '}
                (not the Maps app).
              </li>
              <li>
                Go to <strong className="text-slate-200">Location → Location services → Timeline</strong>.
              </li>
              <li>
                Tap <strong className="text-slate-200">Export Timeline data</strong> and drop the
                saved <code className="text-sky-300">Timeline.json</code> file here.
              </li>
            </ol>
          ) : (
            <ol className="list-decimal space-y-1 pl-4 text-slate-400">
              <li>
                Open the <strong className="text-slate-200">Google Maps</strong> app and tap your
                profile picture.
              </li>
              <li>
                Go to <strong className="text-slate-200">Settings → Location &amp; Privacy</strong>.
              </li>
              <li>
                Tap <strong className="text-slate-200">Export Timeline data</strong> and upload the
                saved <code className="text-sky-300">location-history.json</code> file here.
              </li>
            </ol>
          )}
          <p className="mt-2 text-[11px] text-emerald-400/90">
            100% private: your Timeline file is parsed strictly inside your browser and never leaves
            your device.
          </p>
        </div>
      )}
    </div>
  );
}
