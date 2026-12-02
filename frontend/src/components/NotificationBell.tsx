"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, apiFull } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { cx } from "./ui";

type N = { id: string; title: string; message: string; link?: string; read_at?: string; created_at: string };

export default function NotificationBell({ dark }: { dark?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => apiFull<N[]>("/notifications"), refetchInterval: 30000 });
  const readAll = useMutation({ mutationFn: () => api("/notifications/read-all", { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const unread = q.data?.meta?.unread || 0;
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        className={cx("relative rounded-full p-2", dark ? "text-white/80 hover:bg-white/10" : "text-ink-soft hover:bg-mist")}>
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-marigold px-1 text-[10px] font-bold text-ink">{unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-[22rem] rounded-2xl border border-line bg-white text-ink shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <span className="font-semibold">Notifications</span>
            {unread > 0 && <button className="text-sm font-medium text-lagoon hover:underline" onClick={() => readAll.mutate()}>Mark all read</button>}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {(q.data?.data || []).length === 0 && <li className="px-4 py-8 text-center text-sm text-ink-soft">You&apos;re all caught up.</li>}
            {(q.data?.data || []).map((n) => (
              <li key={n.id} className={cx("border-b border-line/60 px-4 py-3 last:border-0", !n.read_at && "bg-mist")}>
                {n.link ? <Link href={n.link} onClick={() => setOpen(false)} className="block hover:text-lagoon"><Item n={n} /></Link> : <Item n={n} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
function Item({ n }: { n: N }) {
  return (<><p className="text-sm font-semibold">{n.title}</p><p className="mt-0.5 text-sm text-ink-soft">{n.message}</p><p className="mt-1 text-xs text-ink-soft/80">{fmtDateTime(n.created_at)}</p></>);
}
