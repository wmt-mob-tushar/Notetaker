import { useMemo, useState } from "react";
import { Check, ListChecks, Search } from "lucide-react";
import { api, useData, fmtWhen } from "../api.ts";
import { Card, Empty, Pill, cx, inputCls } from "../ui.tsx";

export default function Actions() {
  const { data, setData } = useData<any[]>("/api/action-items", ["meeting"]);
  const [show, setShow] = useState<"open" | "done" | "all">("open");
  const [q, setQ] = useState("");
  const [by, setBy] = useState<"owner" | "meeting">("owner");

  const rows = (data || []).filter(a => (show === "all" || (show === "open" ? !a.done : a.done)) &&
    (!q || `${a.task} ${a.owner} ${a.meeting_title}`.toLowerCase().includes(q.toLowerCase())));
  const groups = useMemo(() => {
    const g = new Map<string, any[]>();
    for (const a of rows) { const k = by === "owner" ? (a.owner || "Unassigned") : a.meeting_title; g.set(k, [...(g.get(k) || []), a]); }
    return [...g].sort((a, b) => b[1].length - a[1].length);
  }, [rows, by]);

  async function toggle(a: any) {
    setData(d => d!.map(x => x.id === a.id ? { ...x, done: a.done ? 0 : 1 } : x));
    await api(`/api/action-items/${a.id}`, { method: "PATCH", body: { done: !a.done } });
  }

  return (
    <div className="fade-in space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Action items</h1>
          <p className="text-mute text-sm mt-1">Every commitment from every meeting, in one place.</p>
        </div>
        <div className="relative w-full sm:w-72"><Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-faint" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter…" className={cx(inputCls, "pl-9")} /></div>
      </div>
      <div className="flex flex-wrap gap-4 justify-between">
        <div className="flex gap-1 rounded-xl border border-line bg-panel p-1">
          {(["open", "done", "all"] as const).map(k => <button key={k} onClick={() => setShow(k)} className={cx("px-3.5 h-8 rounded-lg text-[13px] font-medium capitalize cursor-pointer", show === k ? "bg-panel-2 text-ink" : "text-mute")}>{k}</button>)}
        </div>
        <div className="flex gap-1 rounded-xl border border-line bg-panel p-1">
          {(["owner", "meeting"] as const).map(k => <button key={k} onClick={() => setBy(k)} className={cx("px-3.5 h-8 rounded-lg text-[13px] font-medium cursor-pointer", by === k ? "bg-panel-2 text-ink" : "text-mute")}>By {k}</button>)}
        </div>
      </div>
      {data && rows.length === 0 ? <Card><Empty icon={<ListChecks className="size-5" />} title={show === "open" ? "Nothing open" : "No items"} text="Action items are extracted from each meeting by Claude." /></Card> :
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map(([k, items]) => (
            <Card key={k} className="overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3 border-b border-line bg-panel-2/40"><b className="truncate">{k}</b><span className="text-[12px] text-mute">{items.length}</span></div>
              <div className="divide-y divide-line">
                {items.map(a => (
                  <div key={a.id} className="flex gap-3 px-5 py-3">
                    <button onClick={() => toggle(a)} className={cx("mt-0.5 size-5 shrink-0 rounded-md border grid place-items-center cursor-pointer", a.done ? "bg-emerald-500 border-emerald-500 text-black" : "border-line hover:border-brand")} aria-label="Toggle done">{a.done ? <Check className="size-3.5" /> : null}</button>
                    <div className="min-w-0">
                      <div className={cx("text-[14px] font-medium", a.done && "line-through text-mute")}>{a.task}</div>
                      <div className="flex flex-wrap gap-1.5 mt-1.5 items-center">
                        {by === "meeting" && <Pill>{a.owner || "Unassigned"}</Pill>}
                        {a.due && <Pill>Due {a.due}</Pill>}
                        {a.priority === "high" && <Pill className="text-red-300 border-red-500/30">High</Pill>}
                        {by === "owner" && <a href={`#/meetings/${a.meeting_id}`} className="text-[12px] text-mute hover:text-brand-2 truncate">{a.meeting_title} · {fmtWhen(a.started_at)}</a>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>}
    </div>
  );
}
