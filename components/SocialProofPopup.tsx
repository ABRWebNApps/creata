"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

type ProofEvent = {
  type: "signup" | "purchase" | "search";
  plan: string | null;
  name: string | null;
  platform?: string | null;
  count?: number | null;
  at: string;
};

const PLAN_LABELS: Record<string, string> = {
  free: "Free",
  basic: "Basic",
  pro: "Pro",
  premium: "Premium",
  agency: "Agency",
};

const ICONS: Record<ProofEvent["type"], string> = {
  signup: "👋",
  purchase: "🚀",
  search: "🔍",
};

/** Randomised 10-20s interval. */
function nextDelay() {
  return 10000 + Math.random() * 10000;
}

function who(event: ProofEvent): string {
  return event.name ?? "Someone";
}

function message(event: ProofEvent): string {
  if (event.type === "purchase") {
    const plan = PLAN_LABELS[event.plan ?? ""] ?? "a paid";
    return `${who(event)} just upgraded to ${plan}`;
  }
  if (event.type === "search") {
    const platform = event.platform ? ` on ${event.platform}` : "";
    const found = event.count && event.count > 0 ? ` · ${event.count} leads found` : "";
    return `${who(event)} ran a buying-signal search${platform}${found}`;
  }
  return `${who(event)} just joined Creata`;
}

/** Relative time, computed only on the client after mount (avoids hydration mismatch). */
function timeAgo(iso: string): string {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/**
 * Social proof popup. Shows only real events from /api/social-proof
 * (signups, upgrades, searches), one at a time, every 10-20 seconds.
 * Renders nothing when there are no real events.
 */
export default function SocialProofPopup() {
  const [events, setEvents] = useState<ProofEvent[]>([]);
  const [current, setCurrent] = useState<ProofEvent | null>(null);
  const [ago, setAgo] = useState("");
  const [visible, setVisible] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cursor = useRef(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/social-proof")
      .then((r) => (r.ok ? r.json() : { events: [] }))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.events)) setEvents(data.events);
      })
      .catch(() => {
        // network failure simply means no popups
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (dismissed || events.length === 0) return;
    let hideTimer: ReturnType<typeof setTimeout>;

    const showNext = () => {
      const event = events[cursor.current % events.length];
      cursor.current += 1;
      setCurrent(event);
      setAgo(timeAgo(event.at));
      setVisible(true);
      hideTimer = setTimeout(() => setVisible(false), 6000);
      timer.current = setTimeout(showNext, nextDelay());
    };

    timer.current = setTimeout(showNext, nextDelay());
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, [events, dismissed]);

  if (dismissed || !current) return null;

  return (
    <div
      aria-live="polite"
      className={`fixed bottom-4 left-4 right-4 sm:right-auto z-40 sm:max-w-[20rem] transition-all duration-500 ${
        visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-3 opacity-0"
      }`}
    >
      <div className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white/95 p-3 shadow-lg backdrop-blur dark:border-white/10 dark:bg-gray-900/95">
        <div className="proof-icon flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-blue-50 text-base dark:bg-blue-500/10" aria-hidden="true">
          {ICONS[current.type]}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs leading-snug text-gray-800 dark:text-gray-100">{message(current)}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-gray-500 dark:text-gray-400">
            <span className="analytics-bars text-emerald-500" aria-hidden="true">
              <span style={{ animationDelay: "0s" }} />
              <span style={{ animationDelay: "0.2s" }} />
              <span style={{ animationDelay: "0.4s" }} />
            </span>
            {ago}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Hide activity notifications"
          className="-mr-1 -mt-1 self-start rounded p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
