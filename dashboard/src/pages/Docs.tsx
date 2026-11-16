// Docs: renders docs/guide/*.md (the single source of truth, also readable on disk / in git)
// with architecture diagrams inserted where the Markdown says <!-- diagram:name -->.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BookOpen, Copy, Check, Search, ChevronRight, ExternalLink } from "lucide-react";
import { cx } from "../ui.tsx";
import { DIAGRAMS, DiagramDefs } from "../docs/diagrams.tsx";

const files = import.meta.glob("../../../docs/guide/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

type Page = { slug: string; title: string; md: string; headings: { id: string; text: string }[] };
const slugify = (s: string) => s.toLowerCase().replace(/[`*]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const PAGES: Page[] = Object.keys(files).sort().map(f => {
  const md = files[f];
  const slug = f.split("/").pop()!.replace(/^\d+-/, "").replace(/\.md$/, "");
  const title = /^#\s+(.+)$/m.exec(md)?.[1] || slug;
  const headings = [...md.matchAll(/^##\s+(.+)$/gm)].map(m => ({ id: slugify(m[1]), text: m[1].replace(/[`*]/g, "") }));
  return { slug, title, md, headings };
});

// ---- Markdown → React ---------------------------------------------------------------------

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)|]+)/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("`")) out.push(<code key={k++} className="rounded bg-panel-2 border border-line px-1.5 py-[1px] font-mono text-[.86em] text-ink">{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<b key={k++} className="font-semibold text-ink">{inline(t.slice(2, -2))}</b>);
    else if (t.startsWith("[")) {
      const [, text, href] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t)!;
      out.push(<a key={k++} href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className="text-brand-2 font-medium hover:underline">{text}</a>);
    } else if (t.startsWith("http")) out.push(<a key={k++} href={t} target="_blank" rel="noreferrer" className="text-brand-2 hover:underline break-all">{t}</a>);
    else out.push(<i key={k++}>{inline(t.slice(1, -1))}</i>);
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/** Split a table row on | but not inside `code`. */
function cells(row: string) {
  const out: string[] = []; let cur = "", code = false;
  const r = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (const ch of r) {
    if (ch === "`") code = !code;
    if (ch === "|" && !code) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="group relative my-4 rounded-xl border border-line bg-panel-2 overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-3 h-8 text-[11px] text-mute">
        <span className="font-mono uppercase tracking-wider">{lang || "text"}</span>
        <button className="flex items-center gap-1 hover:text-ink cursor-pointer" onClick={() => { navigator.clipboard?.writeText(code).catch(() => {}); setDone(true); setTimeout(() => setDone(false), 1400); }}>
          {done ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}{done ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-[12.5px] leading-relaxed font-mono text-ink"><code>{code}</code></pre>
    </div>
  );
}

const isList = (l: string) => /^\s*([-*]|\d+\.)\s+/.test(l);

function blocks(lines: string[], keyBase = "b"): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0, k = 0;
  const key = () => `${keyBase}-${k++}`;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const dg = /^<!--\s*diagram:([\w-]+)\s*-->$/.exec(l.trim());
    if (dg) { const D = DIAGRAMS[dg[1]]; if (D) out.push(<D key={key()} />); i++; continue; }
    if (/^\s*<!--/.test(l)) { i++; continue; }
    const fence = /^\s*```(\w*)/.exec(l);
    if (fence) {
      const body: string[] = []; i++;
      const indent = l.match(/^\s*/)![0].length;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { body.push(lines[i].slice(Math.min(indent, lines[i].match(/^\s*/)![0].length))); i++; }
      i++;
      out.push(<CodeBlock key={key()} code={body.join("\n")} lang={fence[1]} />);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) {
      const lvl = h[1].length, text = h[2];
      if (lvl === 1) out.push(<h1 key={key()} className="text-[28px] md:text-[32px] font-extrabold tracking-tight mb-3">{inline(text)}</h1>);
      else if (lvl === 2) out.push(<h2 key={key()} id={slugify(text)} className="scroll-mt-6 mt-10 mb-3 text-[20px] font-bold tracking-tight border-t border-line pt-6">{inline(text)}</h2>);
      else out.push(<h3 key={key()} id={slugify(text)} className="scroll-mt-6 mt-6 mb-2 text-[16px] font-bold">{inline(text)}</h3>);
      i++; continue;
    }
    if (/^\s*\|/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const c = cells(lines[i]);
        if (!c.every(x => /^:?-{2,}:?$/.test(x))) rows.push(c);
        i++;
      }
      out.push(
        <div key={key()} className="my-4 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-[13px] border-collapse">
            <thead><tr className="bg-panel-2">{rows[0]?.map((c, j) => <th key={j} className="text-left font-semibold px-3 py-2 border-b border-line whitespace-nowrap">{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map((r, ri) => <tr key={ri} className="border-b border-line last:border-0 align-top">{r.map((c, j) => <td key={j} className={cx("px-3 py-2 leading-relaxed", j === 0 ? "text-ink font-medium" : "text-mute")}>{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>);
      continue;
    }
    if (/^\s*>/.test(l)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
      out.push(<blockquote key={key()} className="my-4 rounded-xl border border-brand/30 bg-brand/8 px-4 py-3 text-[13.5px] leading-relaxed">{blocks(q, key())}</blockquote>);
      continue;
    }
    if (isList(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const base = l.match(/^\s*/)![0].length;
      const items: string[][] = [];
      while (i < lines.length) {
        const cur = lines[i];
        const ind = cur.match(/^\s*/)![0].length;
        if (isList(cur) && ind === base) { items.push([cur.replace(/^\s*([-*]|\d+\.)\s+/, "")]); i++; continue; }
        if (cur.trim() && ind > base) { items[items.length - 1].push(cur.slice(Math.min(ind, base + 3))); i++; continue; }
        if (!cur.trim() && i + 1 < lines.length && lines[i + 1].match(/^\s*/)![0].length > base && lines[i + 1].trim()) { items[items.length - 1].push(""); i++; continue; }
        break;
      }
      const L = ordered ? "ol" : "ul";
      out.push(
        <L key={key()} className={cx("my-3 space-y-1.5 pl-5 text-[14px] leading-relaxed text-mute marker:text-faint", ordered ? "list-decimal" : "list-disc")}>
          {items.map((it, j) => (
            <li key={j} className="pl-1">
              <span className="text-ink/90">{inline(it[0])}</span>
              {it.length > 1 && <div className="mt-1">{blocks(it.slice(1).map(x => x.replace(/^ {0,3}/, "")), `${key()}-${j}`)}</div>}
            </li>
          ))}
        </L>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(#{1,4}\s|\||```|>|<!--)/.test(lines[i]) && !isList(lines[i])) { para.push(lines[i].trim()); i++; }
    out.push(<p key={key()} className="my-3 text-[14.5px] leading-[1.75] text-ink/85">{inline(para.join(" "))}</p>);
  }
  return out;
}

// ---- page -----------------------------------------------------------------------------------

export default function Docs({ path }: { path: string }) {
  const slug = path.replace(/^\/docs\/?/, "").split("#")[0] || PAGES[0]?.slug;
  const page = PAGES.find(p => p.slug === slug) || PAGES[0];
  const idx = PAGES.indexOf(page);
  const [q, setQ] = useState("");
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    return PAGES.flatMap(p => p.md.split("\n").filter(l => l.toLowerCase().includes(s) && !l.startsWith("<!--")).slice(0, 3)
      .map(l => ({ p, line: l.replace(/[|#*`>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 110) }))).slice(0, 12);
  }, [q]);
  const content = useMemo(() => blocks(page.md.split("\n"), page.slug), [page]);
  useEffect(() => { document.querySelector("main")?.scrollTo({ top: 0 }); }, [page.slug]);
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  if (!page) return <div className="text-mute">No docs found in docs/guide/.</div>;
  return (
    <div className="flex gap-8">
      <DiagramDefs />
      {/* page list */}
      <aside className="hidden lg:block w-[210px] shrink-0">
        <div className="sticky top-0 space-y-4">
          <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[.08em] text-mute"><BookOpen className="size-4 text-brand-2" />Documentation</div>
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 size-4 text-faint" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search docs…" aria-label="Search docs"
              className="w-full h-9 rounded-lg border border-line bg-panel pl-8 pr-2 text-[13px] outline-none focus:border-brand/60" />
            {hits.length > 0 && (
              <div className="absolute z-20 mt-1 w-[340px] rounded-xl border border-line bg-panel shadow-2xl p-1 max-h-[60vh] overflow-y-auto">
                {hits.map((h, i) => (
                  <a key={i} href={`#/docs/${h.p.slug}`} onClick={() => setQ("")} className="block rounded-lg px-3 py-2 hover:bg-panel-2">
                    <div className="text-[11px] font-semibold text-brand-2">{h.p.title}</div>
                    <div className="text-[12.5px] text-mute truncate">{h.line}</div>
                  </a>
                ))}
              </div>
            )}
          </div>
          <nav className="flex flex-col gap-0.5">
            {PAGES.map((p, i) => (
              <a key={p.slug} href={`#/docs/${p.slug}`} className={cx("flex items-center gap-2 rounded-lg px-3 h-9 text-[13.5px] font-medium transition-colors",
                p === page ? "bg-brand/12 text-ink" : "text-mute hover:text-ink hover:bg-panel-2")}>
                <span className={cx("w-5 text-[11px] font-mono", p === page ? "text-brand-2" : "text-faint")}>{String(i + 1).padStart(2, "0")}</span>{p.title}
              </a>
            ))}
          </nav>
        </div>
      </aside>

      {/* content */}
      <article className="min-w-0 flex-1 max-w-[900px] fade-in" key={page.slug}>
        <div className="lg:hidden mb-4">
          <select value={page.slug} onChange={e => { location.hash = `/docs/${e.target.value}`; }} aria-label="Docs page"
            className="w-full h-10 rounded-lg border border-line bg-panel px-3 text-sm">
            {PAGES.map((p, i) => <option key={p.slug} value={p.slug}>{i + 1}. {p.title}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-1 text-[12px] text-faint mb-2">Docs<ChevronRight className="size-3" /><span className="text-mute">{page.title}</span></div>
        {content}
        <div className="mt-12 grid grid-cols-2 gap-3 border-t border-line pt-6">
          {idx > 0 ? <a href={`#/docs/${PAGES[idx - 1].slug}`} className="rounded-xl border border-line p-4 hover:bg-panel-2"><div className="text-[11px] text-faint">Previous</div><div className="font-semibold">{PAGES[idx - 1].title}</div></a> : <span />}
          {idx < PAGES.length - 1 ? <a href={`#/docs/${PAGES[idx + 1].slug}`} className="rounded-xl border border-line p-4 text-right hover:bg-panel-2"><div className="text-[11px] text-faint">Next</div><div className="font-semibold">{PAGES[idx + 1].title}</div></a> : <span />}
        </div>
        <p className="mt-6 text-[12px] text-faint">Source: <code className="font-mono">docs/guide/</code> in the wmt-notetaker folder. Edit the Markdown and run <code className="font-mono">bun run build</code>.</p>
      </article>

      {/* on this page */}
      <aside className="hidden 2xl:block w-[200px] shrink-0">
        <div className="sticky top-0">
          <div className="text-[11px] font-semibold uppercase tracking-[.08em] text-faint mb-2">On this page</div>
          <div className="flex flex-col gap-1 border-l border-line">
            {page.headings.map(h => (
              <button key={h.id} onClick={() => jump(h.id)} className="text-left pl-3 -ml-px border-l border-transparent hover:border-brand text-[12.5px] text-mute hover:text-ink py-0.5 cursor-pointer">{h.text}</button>
            ))}
          </div>
          <a href="https://docs.attendee.dev/" target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-1 text-[12px] text-brand-2 hover:underline">Attendee API docs<ExternalLink className="size-3" /></a>
        </div>
      </aside>
    </div>
  );
}
