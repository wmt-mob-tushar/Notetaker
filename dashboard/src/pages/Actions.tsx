import { useEffect, useMemo, useState } from "react";
import { Check, ListChecks, Plus, Video, CalendarDays, X, Sparkles } from "lucide-react";
import { api, useData, clock } from "../api.ts";
import { Button, Empty, cx, inputCls } from "../ui.tsx";

const DAY = 86400e3;
const sod = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** "2026-11-20", "Nov 20 2026"… → ms, or null when the text isn't a date ("Friday", "next week") */
const parseDue = (s?: string | null) => { if (!s) return null; const t = Date.parse(s); return Number.isNaN(t) ? null : sod(t); };
function dueLabel(a: any): { text: string; tone: "bad" | "warn" | "mute" } {
  const t = parseDue(a.due), now = sod(Date.now());
  if (!a.due) return { text: "No date", tone: "mute" };
  if (t === null) return { text: a.due, tone: "mute" };
  const d = Math.round((t - now) / DAY);
  if (d < 0) return { text: new Date(t).toLocaleDateString([], { month: "short", day: "numeric" }), tone: a.done ? "mute" : "bad" };
  if (d === 0) return { text: "Today", tone: a.done ? "mute" : "warn" };
  if (d === 1) return { text: "Tomorrow", tone: a.done ? "mute" : "warn" };
  if (d < 7) return { text: new Date(t).toLocaleDateString([], { weekday: "short" }), tone: "mute" };
  return { text: new Date(t).toLocaleDateString([], { month: "short", day: "numeric" }), tone: "mute" };
}
const initials = (n: string) => n.split(/[\s@.]+/).filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase();
const AV = ["#5B4BC4", "#2F6B5A", "#3B4A6B", "#7A4B2F", "#7A2F3E", "#6B3B5E"];

export default function Actions({ state, toast }: { state?: any; toast?: (t: any) => void }) {
  const { data, setData, reload } = useData<any[]>("/api/action-items", ["meeting"]);
  const { data: meetings } = useData<any[]>("/api/meetings", ["meeting"]);
  const [tab, setTab] = useState<"mine" | "open" | "overdue" | "done">("open");
  const [adding, setAdding] = useState(false);
  const all = data || [];
  const me: string = state?.google?.name || (state?.google?.email || "").split("@")[0] || "";
  const first = me.split(/\s+/)[0]?.toLowerCase();
  const mine = (a: any) => !!first && !!a.owner && (a.owner.toLowerCase().includes(first) || me.toLowerCase().includes(a.owner.toLowerCase()));
  const overdue = (a: any) => { const t = parseDue(a.due); return !a.done && t !== null && t < sod(Date.now()); };

  const counts = { mine: all.filter(a => !a.done && mine(a)).length, open: all.filter(a => !a.done).length, overdue: all.filter(overdue).length, done: all.filter(a => a.done).length };
  const rows = all.filter(a => tab === "mine" ? !a.done && mine(a) : tab === "open" ? !a.done : tab === "overdue" ? overdue(a) : !!a.done);
  const review = all.filter(a => !a.done && !a.owner);

  const groups = useMemo(() => {
    if (tab === "done") return [{ k: "Done", dot: "bg-ok", items: rows }];
    const now = sod(Date.now());
    const g = [
      { k: "Overdue", dot: "bg-bad", items: rows.filter(overdue) },
      { k: "Due this week", dot: "bg-warn", items: rows.filter(a => { const t = parseDue(a.due); return t !== null && t >= now && t < now + 7 * DAY; }) },
      { k: "Later & no date", dot: "bg-faint", items: rows.filter(a => { const t = parseDue(a.due); return t === null || t >= now + 7 * DAY; }) },
    ];
    return g.filter(x => x.items.length);
  }, [rows, tab]);

  async function toggle(a: any) {
    setData(d => d!.map(x => x.id === a.id ? { ...x, done: a.done ? 0 : 1 } : x));
    await api(`/api/action-items/${a.id}`, { method: "PATCH", body: { done: !a.done } }).catch(e => { toast?.({ kind: "error", text: e.message }); reload(); });
  }
  async function accept(a: any) {
    setData(d => d!.map(x => x.id === a.id ? { ...x, owner: me } : x));
    await api(`/api/action-items/${a.id}`, { method: "PATCH", body: { owner: me } }).catch(e => { toast?.({ kind: "error", text: e.message }); reload(); });
  }
  async function dismiss(a: any) {
    setData(d => d!.filter(x => x.id !== a.id));
    await api(`/api/action-items/${a.id}`, { method: "DELETE" }).catch(e => { toast?.({ kind: "error", text: e.message }); reload(); });
  }

  const TABS: ["mine" | "open" | "overdue" | "done", string, number][] = [["mine", "Assigned to me", counts.mine], ["open", "All open", counts.open], ["overdue", "Overdue", counts.overdue], ["done", "Done", counts.done]];

  return (
    <div className="fade-in -mx-4 md:-mx-10 -my-6 md:-my-8">
      <div className="px-4 md:px-10 pt-6 md:pt-8">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[28px] font-semibold tracking-tight">Action items</h1>
          <span className="flex-1" />
          <Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" />New action item</Button>
        </div>
        <div className="mt-6 flex gap-7 overflow-x-auto overflow-y-hidden">
          {TABS.map(([k, l, n]) => (
            <button key={k} onClick={() => setTab(k)} className={cx("relative pb-3 text-[15px] font-medium whitespace-nowrap cursor-pointer", tab === k ? "text-ink" : "text-mute hover:text-ink")}>
              {l} <span className={cx("font-mono text-[12px] ml-1", k === "overdue" && n > 0 ? "text-bad" : "text-faint")}>{n}</span>
              {tab === k && <span className="absolute left-0 right-0 -bottom-px h-0.5 rounded-full bg-brand" />}
            </button>
          ))}
        </div>
      </div>
      <div className="border-t border-line-subtle" />

      <div className={cx("grid", review.length > 0 && "xl:grid-cols-[minmax(0,1fr)_400px]")}>
        <div className="px-4 md:px-10 py-6 min-w-0 space-y-7">
          {data === null ? <div className="space-y-3">{[0, 1, 2, 3].map(i => <div key={i} className="h-14 rounded-lg shimmer" />)}</div>
            : groups.length === 0 ? <Empty icon={<ListChecks className="size-5" />} title={tab === "done" ? "Nothing done yet" : tab === "overdue" ? "Nothing overdue" : tab === "mine" ? "Nothing assigned to you" : "Nothing open"} text={all.length === 0 ? "Action items are extracted from each meeting's notes. You can also add one yourself." : undefined} />
              : groups.map(g => (
                <section key={g.k}>
                  <div className="flex items-center gap-2.5 mb-2 px-1"><span className={cx("size-2 rounded-full", g.dot)} /><h2 className="text-[15px] font-semibold">{g.k}</h2><span className="text-[13px] text-faint">{g.items.length}</span></div>
                  <div>
                    {g.items.map(a => {
                      const due = dueLabel(a);
                      return (
                        <div key={a.id} className="flex items-center gap-4 rounded-[10px] border-b border-line-subtle px-3 py-3.5 hover:bg-panel/60 transition-colors">
                          <button onClick={() => toggle(a)} aria-label="Toggle done" className={cx("size-6 shrink-0 rounded-full border-2 grid place-items-center cursor-pointer", a.done ? "border-ok bg-ok text-bg" : g.k === "Overdue" ? "border-bad" : "border-line hover:border-brand")}>{a.done ? <Check className="size-3.5" /> : null}</button>
                          <div className="min-w-0 flex-1">
                            <div className={cx("text-[15px] font-medium", a.done && "line-through text-mute")}>{a.task}</div>
                            <a href={`#/meetings/${a.meeting_id}`} className="mt-1 inline-flex items-center gap-2 text-[13px] text-mute hover:text-ink"><Video className="size-3.5" /><span className="truncate">{a.meeting_title}</span>{a.quote_ts != null && <span className="font-mono text-[12px] text-brand-2">{clock(a.quote_ts)}</span>}</a>
                          </div>
                          {a.owner && <span title={a.owner} className="size-8 shrink-0 rounded-full grid place-items-center text-[11px] font-semibold text-white" style={{ background: AV[a.owner.length % AV.length] }}>{initials(a.owner)}</span>}
                          <span className={cx("hidden sm:inline-flex w-[110px] items-center gap-2 text-[14px]", due.tone === "bad" ? "text-bad" : due.tone === "warn" ? "text-warn" : "text-mute")}><CalendarDays className="size-4" />{due.text}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
        </div>

        {review.length > 0 && (
          <aside className="border-t xl:border-t-0 xl:border-l border-line-subtle px-5 py-6 space-y-4">
            <div><div className="flex items-center gap-2 text-[16px] font-semibold"><Sparkles className="size-4 text-brand-2" />Detected by AI · needs review</div><p className="mt-1 text-[13px] text-mute">These have no owner yet. Assign them to yourself or dismiss them.</p></div>
            {review.slice(0, 6).map(a => (
              <div key={a.id} className="rounded-xl border border-line-subtle bg-panel p-4">
                <div className="text-[15px] font-semibold leading-snug">{a.task}</div>
                <a href={`#/meetings/${a.meeting_id}`} className="mt-2 flex items-center gap-2 text-[12.5px] text-faint hover:text-ink"><span className="truncate">{a.meeting_title}</span>{a.quote_ts != null && <span className="font-mono text-brand-2">{clock(a.quote_ts)}</span>}</a>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button onClick={() => dismiss(a)} className="h-10 inline-flex items-center justify-center gap-2 rounded-lg border border-line-subtle bg-panel-2 text-[14px] hover:bg-panel-3 cursor-pointer"><X className="size-4" />Dismiss</button>
                  <button onClick={() => accept(a)} disabled={!me} className="h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-brand text-[14px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"><Check className="size-4" />Accept</button>
                </div>
              </div>
            ))}
          </aside>
        )}
      </div>

      {adding && <NewItem meetings={meetings || []} me={me} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); toast?.({ kind: "success", text: "Action item added" }); }} onError={m => toast?.({ kind: "error", text: m })} />}
    </div>
  );
}

function NewItem({ meetings, me, onClose, onSaved, onError }: { meetings: any[]; me: string; onClose: () => void; onSaved: () => void; onError: (m: string) => void }) {
  const [task, setTask] = useState("");
  const [meeting, setMeeting] = useState(meetings[0]?.id || "");
  const [owner, setOwner] = useState(me);
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api("/api/action-items", { body: { task, meeting_id: meeting, owner, due } }); onSaved(); } catch (er: any) { onError(er.message); }
    setBusy(false);
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label="New action item">
      <form onSubmit={save} onClick={e => e.stopPropagation()} className="w-full max-w-[460px] space-y-4 rounded-xl border border-line bg-panel p-6 shadow-2xl fade-in">
        <h2 className="text-[17px] font-semibold">New action item</h2>
        <label className="block"><div className="mb-1.5 text-[13px] text-mute">What needs to be done?</div><input autoFocus value={task} onChange={e => setTask(e.target.value)} className={inputCls} placeholder="e.g. Send the pricing FAQ to Ana" /></label>
        <label className="block"><div className="mb-1.5 text-[13px] text-mute">Meeting</div>
          <select value={meeting} onChange={e => setMeeting(e.target.value)} className={inputCls}>{meetings.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><div className="mb-1.5 text-[13px] text-mute">Owner</div><input value={owner} onChange={e => setOwner(e.target.value)} className={inputCls} placeholder="Unassigned" /></label>
          <label className="block"><div className="mb-1.5 text-[13px] text-mute">Due date</div><input type="date" value={due} onChange={e => setDue(e.target.value)} className={inputCls} /></label>
        </div>
        <div className="flex justify-end gap-2 pt-1"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!task.trim() || !meeting}>Add</Button></div>
      </form>
    </div>
  );
}
