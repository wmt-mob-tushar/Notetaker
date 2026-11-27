import { useCallback, useEffect, useRef, useState } from "react";

/** True inside the Cadence desktop app (Electron window), false in a normal browser. */
export const isDesktop = () => typeof navigator !== "undefined" && /Electron\//.test(navigator.userAgent);

/**
 * Start the Google Calendar sign-in. In a browser it simply navigates. In the desktop app it opens the user's DEFAULT browser
 * (where they're already signed in to Google) and waits for the sign-in to finish there, then reloads this window signed in.
 */
export function connectGoogle() {
  if (!isDesktop()) { location.href = "/api/google/connect"; return; }
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, "0")).join("");
  // the OAuth redirect URI uses "localhost", so the browser must start from the same host or its cookies won't match
  window.open(`http://localhost:${location.port || 4545}/api/google/connect?desktop=${nonce}`);
  const bar = document.createElement("div");
  bar.setAttribute("role", "status");
  bar.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;display:flex;gap:14px;align-items:center;padding:12px 16px;border-radius:10px;background:#161A23;border:1px solid #292E3A;color:#F5F6FA;font:13px Inter,system-ui,sans-serif;box-shadow:0 20px 50px rgba(0,0,0,.5)";
  bar.innerHTML = '<span>Finish signing in with Google in your browser…</span><button style="all:unset;cursor:pointer;color:#ABA2FF">Cancel</button>';
  document.body.appendChild(bar);
  let done = false;
  const stop = () => { done = true; clearInterval(t); bar.remove(); };
  bar.querySelector("button")!.addEventListener("click", stop);
  const t = setInterval(async () => {
    if (done) return;
    try { const r = await (await fetch(`/api/google/desktop-claim?nonce=${nonce}`)).json(); if (r.ok) { stop(); location.reload(); } } catch {}
  }, 1500);
  setTimeout(stop, 5 * 60_000);
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(path, {
    method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
    headers: { ...(opts.body !== undefined && !(opts.body instanceof FormData) ? { "content-type": "application/json" } : {}), ...(isDesktop() ? { "x-wmt-desktop": "1" } : {}) },
    body: opts.body instanceof FormData ? opts.body : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j as T;
}

type Listener = (ev: string, data: any) => void;
const listeners = new Set<Listener>();
let es: EventSource | null = null;
function ensureSSE() {
  if (es) return;
  es = new EventSource("/api/events");
  for (const ev of ["meeting", "progress", "toast", "reminder", "calendar", "capture", "levels", "install"]) {
    es.addEventListener(ev, e => { const d = JSON.parse((e as MessageEvent).data); listeners.forEach(l => l(ev, d)); });
  }
  es.onerror = () => { es?.close(); es = null; setTimeout(ensureSSE, 3000); };
}
export function useEvents(fn: Listener) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => { ensureSSE(); const l: Listener = (e, d) => ref.current(e, d); listeners.add(l); return () => { listeners.delete(l); }; }, []);
}

/** Fetch + refetch when any of the given SSE events fire. */
export function useData<T = any>(path: string | null, events: string[] = ["meeting"]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!path) return;
    try { setData(await api<T>(path)); setError(null); } catch (e: any) { setError(e.message); }
  }, [path]);
  useEffect(() => { setData(null); load(); }, [load]);
  const t = useRef<any>(null);
  useEvents(ev => { if (events.includes(ev)) { clearTimeout(t.current); t.current = setTimeout(load, 250); } });
  return { data, error, reload: load, setData };
}

export const fmtDur = (s?: number | null) => {
  if (!s) return "—";
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${Math.max(1, m)} min`;
};
export const clock = (t: number) => {
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
};
export const fmtWhen = (ms?: number | null) => {
  if (!ms) return "";
  const d = new Date(ms), today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const yest = new Date(today.getTime() - 86400e3).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (sameDay) return `Today, ${time}`;
  if (yest) return `Yesterday, ${time}`;
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" }) + `, ${time}`;
};
export const until = (ms: number) => {
  const m = Math.round((ms - Date.now()) / 60000);
  if (m <= 0) return "now";
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `in ${h}h ${m % 60 ? `${m % 60}m` : ""}` : `in ${Math.round(h / 24)}d`;
};
export const LANG: Record<string, string> = { en: "English", hi: "Hindi", gu: "Gujarati", mr: "Marathi", mixed: "Mixed", ta: "Tamil", te: "Telugu", bn: "Bengali", fr: "French", de: "German", es: "Spanish" };
export const ENGINE: Record<string, string> = { parakeet: "Parakeet v2", parakeet3: "Parakeet v3", sarvam: "Sarvam", "sarvam-batch": "Sarvam (diarized)", groq_turbo: "Groq turbo", groq: "Groq large-v3", whisper: "Whisper", indic: "Indic model" };
