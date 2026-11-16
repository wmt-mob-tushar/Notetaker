import type { ReactNode, ButtonHTMLAttributes } from "react";
import { Loader2 } from "lucide-react";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

export function Button({ variant = "ghost", size = "md", loading, className, children, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "outline" | "danger"; size?: "sm" | "md"; loading?: boolean }) {
  return (
    <button {...p} disabled={p.disabled || loading}
      className={cx("inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-all disabled:opacity-50 disabled:pointer-events-none cursor-pointer whitespace-nowrap",
        size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
        variant === "primary" && "bg-brand text-white hover:brightness-110 active:scale-[.98] shadow-[0_6px_20px_-6px] shadow-brand/60",
        variant === "ghost" && "text-mute hover:text-ink hover:bg-panel-2",
        variant === "outline" && "border border-line text-ink hover:bg-panel-2",
        variant === "danger" && "border border-red-500/30 text-red-400 hover:bg-red-500/10",
        className)}>
      {loading && <Loader2 className="size-4 animate-spin" />}{children}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-2xl border border-line bg-panel", className)}>{children}</div>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <h2 className="text-[13px] font-semibold uppercase tracking-[.08em] text-mute">{children}</h2>
      {action}
    </div>
  );
}

const STATUS: Record<string, { label: string; tone: string; live?: boolean }> = {
  scheduled: { label: "Scheduled", tone: "text-mute bg-panel-2" },
  joining: { label: "Joining", tone: "text-sky-300 bg-sky-500/10", live: true },
  waiting_room: { label: "In waiting room", tone: "text-amber-300 bg-amber-500/10", live: true },
  recording: { label: "Recording", tone: "text-red-300 bg-red-500/10", live: true },
  finalizing: { label: "Saving video", tone: "text-violet-300 bg-violet-500/10", live: true },
  transcribing: { label: "Transcribing", tone: "text-brand-2 bg-brand/10", live: true },
  summarizing: { label: "Writing notes", tone: "text-emerald-300 bg-emerald-500/10", live: true },
  ready: { label: "Ready", tone: "text-emerald-300 bg-emerald-500/10" },
  failed: { label: "Failed", tone: "text-red-300 bg-red-500/10" },
};

export function StatusChip({ status }: { status: string }) {
  const s = STATUS[status] || { label: status, tone: "text-mute bg-panel-2" };
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold", s.tone)}>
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
      <div className="size-12 rounded-2xl bg-panel-2 grid place-items-center text-mute mb-4">{icon}</div>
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

const PALETTE = ["#6E86FF", "#34D399", "#F59E0B", "#F472B6", "#22D3EE", "#A78BFA", "#FB923C", "#4ADE80"];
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
export const inputCls = "w-full h-10 rounded-lg border border-line bg-panel-2 px-3 text-sm outline-none focus:border-brand/60 focus:ring-2 focus:ring-brand/20 placeholder:text-faint";
