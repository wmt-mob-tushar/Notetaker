import { useEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from "react";
import { Check, ChevronDown, Loader2, TriangleAlert } from "lucide-react";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

export function Button({ variant = "ghost", size = "md", loading, className, children, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "outline" | "danger"; size?: "sm" | "md"; loading?: boolean }) {
  return (
    <button {...p} disabled={p.disabled || loading}
      className={cx("inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer whitespace-nowrap",
        size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
        variant === "primary" && "bg-brand text-white hover:bg-[var(--accent-hover)] active:scale-[.98]",
        variant === "ghost" && "text-mute hover:text-ink hover:bg-panel-2",
        variant === "outline" && "border border-line text-ink hover:bg-panel-2",
        variant === "danger" && "border border-bad/30 text-bad hover:bg-bad/10",
        className)}>
      {loading && <Loader2 className="size-4 animate-spin" />}{children}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-[10px] border border-line-subtle bg-panel", className)}>{children}</div>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <h2 className="text-[13px] font-semibold text-ink">{children}</h2>
      {action}
    </div>
  );
}

const STATUS: Record<string, { label: string; tone: string; live?: boolean }> = {
  scheduled: { label: "Scheduled", tone: "text-mute bg-panel-2" },
  joining: { label: "Joining", tone: "text-info bg-info/12", live: true },
  waiting_room: { label: "In waiting room", tone: "text-warn bg-warn/12", live: true },
  recording: { label: "Recording", tone: "text-bad bg-bad/12", live: true },
  finalizing: { label: "Saving video", tone: "text-brand-2 bg-brand/12", live: true },
  transcribing: { label: "Transcribing", tone: "text-brand-2 bg-brand/12", live: true },
  summarizing: { label: "Writing notes", tone: "text-ok bg-ok/12", live: true },
  ready: { label: "Ready", tone: "text-ok bg-ok/12" },
  failed: { label: "Failed", tone: "text-bad bg-bad/12" },
};

export function StatusChip({ status }: { status: string }) {
  const s = STATUS[status] || { label: status, tone: "text-mute bg-panel-2" };
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 h-[22px] text-[11.5px] font-medium", s.tone)}>
      <span className={cx("size-1.5 rounded-full bg-current", s.live && "pulse-dot")} />{s.label}
    </span>
  );
}
export const isLive = (s: string) => !!STATUS[s]?.live;

export function Pill({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[11px] font-medium text-mute", className)}>{children}</span>;
}

export function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center py-14 px-6">
      <div className="size-12 rounded-[10px] bg-panel-2 grid place-items-center text-mute mb-4">{icon}</div>
      <div className="font-semibold">{title}</div>
      {text && <p className="text-sm text-mute mt-1 max-w-sm">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={cx("relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors cursor-pointer", checked ? "bg-brand" : "bg-line")}>
      <span className={cx("absolute top-[3px] size-4 rounded-full bg-white transition-all shadow", checked ? "left-[19px]" : "left-[3px]")} />
    </button>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-panel-2 overflow-hidden">
      <div className="h-full rounded-full bg-gradient-to-r from-brand to-brand-2 transition-all duration-500" style={{ width: `${Math.round(Math.max(0.02, value) * 100)}%` }} />
    </div>
  );
}

const PALETTE = ["#8275FF", "#29C98B", "#F5B94C", "#F472B6", "#4D8DFF", "#ABA2FF", "#FB923C", "#4ADE80"];
export function speakerColor(name: string | null | undefined, all: string[]) {
  if (!name) return "#8d95a8";
  const i = all.indexOf(name);
  return PALETTE[(i < 0 ? name.length : i) % PALETTE.length];
}

export function Avatar({ name, color }: { name: string; color: string }) {
  const init = name.split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
  return <span className="size-7 shrink-0 rounded-full grid place-items-center text-[11px] font-bold text-black/80" style={{ background: color }}>{init}</span>;
}

export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block">
    <div className="text-[13px] font-medium mb-1.5">{label}</div>
    {children}
    {hint && <div className="text-xs text-faint mt-1.5">{hint}</div>}
  </label>
);
export const inputCls = "w-full h-9 rounded-lg border border-line bg-panel-2 px-3 text-sm outline-none focus:border-brand/60 focus:ring-2 focus:ring-brand/20 placeholder:text-faint";

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="inline-flex h-5 items-center rounded-[5px] border border-line bg-panel-2 px-1.5 font-mono text-[10.5px] text-faint">{children}</kbd>
);

const AV = ["#5B4BC4", "#3B4A6B", "#7A4B2F", "#2F4E7A", "#7A2F3E", "#6B3B5E", "#4A5A2F", "#2F6B5A"];
export function Avatars({ people, max = 3 }: { people: any[]; max?: number }) {
  const names = (people || []).map(p => (typeof p === "string" ? p : p?.name || p?.email || "?"));
  if (!names.length) return null;
  const ini = (n: string) => n.split(/[\s@.]+/).filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <span className="inline-flex items-center">
      {names.slice(0, max).map((n, i) => <span key={i} title={n} className="-ml-1.5 first:ml-0 size-5 rounded-full grid place-items-center text-[8px] font-semibold text-white ring-2 ring-bg" style={{ background: AV[(n.length + i) % AV.length] }}>{ini(n)}</span>)}
      {names.length > max && <span className="-ml-1.5 h-5 rounded-full bg-panel-3 px-1.5 grid place-items-center text-[9px] text-mute ring-2 ring-bg">+{names.length - max}</span>}
    </span>
  );
}

/** Dark-themed dropdown (the native <select> list ignores the app theme). Closes on outside click, Escape and Tab; arrow keys move, Enter picks. */
export function Select<T extends string | number>({ value, options, onChange, label, className }:
  { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const cur = options.findIndex(o => o[0] === value);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  const toggle = () => { setHi(Math.max(0, cur)); setOpen(o => !o); };
  const pick = (v: T) => { setOpen(false); if (v !== value) onChange(v); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") return setOpen(false);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!open) return toggle(); setHi(h => (h + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open ? pick(options[hi][0]) : toggle(); }
  };
  return (
    <div ref={root} className={cx("relative", className)}>
      <button type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={toggle} onKeyDown={onKey}
        className={cx("flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border bg-panel-2 px-3 text-left text-[13px] outline-none transition hover:border-brand/60 focus-visible:border-brand/60", open ? "border-brand/60" : "border-line-subtle")}>
        <span className="truncate">{options[cur]?.[1] ?? ""}</span>
        <ChevronDown className={cx("size-4 shrink-0 text-mute transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul role="listbox" aria-label={label} className="absolute right-0 z-30 mt-1.5 max-h-64 w-full min-w-[180px] overflow-auto rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/40">
          {options.map(([v, text], i) => (
            <li key={String(v)} role="option" aria-selected={v === value} onMouseEnter={() => setHi(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(v)}
              className={cx("flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-[13px]", i === hi ? "bg-brand/12 text-white" : "text-mute", v === value && "text-white")}>
              <span>{text}</span>{v === value && <Check className="size-4 text-brand" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- in-app confirm dialog (replaces the system confirm() popup) ---------------------------------
type ConfirmOpts = { title: string; text?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean };
let openConfirm: ((o: ConfirmOpts, done: (ok: boolean) => void) => void) | null = null;

/** `if (!(await confirmDialog({ title: "Delete?", danger: true }))) return;`  Needs <ConfirmHost /> mounted once. */
export function confirmDialog(o: ConfirmOpts): Promise<boolean> {
  return new Promise(res => { if (openConfirm) openConfirm(o, res); else res(window.confirm(o.title + (o.text ? `\n${o.text}` : ""))); });
}

export function ConfirmHost() {
  const [st, setSt] = useState<{ o: ConfirmOpts; done: (ok: boolean) => void } | null>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { openConfirm = (o, done) => setSt(cur => { cur?.done(false); return { o, done }; }); return () => { openConfirm = null; }; }, []);
  useEffect(() => {
    if (!st) return;
    okRef.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(false); };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [st]);
  const close = (ok: boolean) => { st?.done(ok); setSt(null); };
  if (!st) return null;
  const { o } = st;
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-4 backdrop-blur-[2px]" onMouseDown={e => { if (e.target === e.currentTarget) close(false); }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="cf-title" className="w-full max-w-[420px] rounded-2xl border border-line bg-panel p-6 shadow-2xl shadow-black/50">
        <div className="flex gap-4">
          <span className={cx("grid size-10 shrink-0 place-items-center rounded-full", o.danger ? "bg-bad/12 text-bad" : "bg-brand/12 text-brand")}><TriangleAlert className="size-5" /></span>
          <div className="min-w-0">
            <h2 id="cf-title" className="text-[16px] font-semibold">{o.title}</h2>
            {o.text && <p className="mt-1.5 text-[13.5px] leading-relaxed text-mute">{o.text}</p>}
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={() => close(false)} className="h-10 cursor-pointer rounded-lg border border-line px-4 text-[14px] transition hover:bg-panel-2">{o.cancelLabel || "Cancel"}</button>
          <button ref={okRef} type="button" onClick={() => close(true)} className={cx("h-10 cursor-pointer rounded-lg px-4 text-[14px] font-medium text-white transition hover:brightness-110", o.danger ? "bg-bad" : "bg-brand")}>{o.confirmLabel || "Confirm"}</button>
        </div>
      </div>
    </div>
  );
}
