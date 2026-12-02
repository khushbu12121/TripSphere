"use client";
import { clsx } from "clsx";
import { AlertTriangle, Check, ImageOff, Loader2, X } from "lucide-react";
import { createContext, forwardRef, useCallback, useContext, useEffect, useState } from "react";
import { ApiError } from "@/lib/api";

export const cx = clsx;

// ───────── Buttons ─────────
type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "dark" | "outline" | "ghost" | "danger"; size?: "sm" | "md" | "lg"; loading?: boolean };
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = "dark", size = "md", loading, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55",
        size === "sm" && "h-8 px-3 text-sm", size === "md" && "h-10 px-4 text-[15px]", size === "lg" && "h-12 px-6 text-base",
        variant === "primary" && "bg-marigold text-ink hover:bg-marigold-deep",
        variant === "dark" && "bg-lagoon text-white hover:bg-lagoon-deep",
        variant === "outline" && "border border-line bg-white text-ink hover:border-lagoon hover:text-lagoon",
        variant === "ghost" && "text-ink-soft hover:bg-mist hover:text-ink",
        variant === "danger" && "bg-chili text-white hover:bg-[#a43422]",
        className,
      )}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

// ───────── Form fields ─────────
export function Field({ label, error, hint, children, className }: { label: string; error?: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-sm text-chili" role="alert">{error}</span> : hint ? <span className="mt-1 block text-xs text-ink-soft">{hint}</span> : null}
    </label>
  );
}
const fieldCls = "rounded-[10px] border border-line bg-white px-3 py-2 text-[15px] text-ink placeholder:text-ink-soft/60 focus:border-lagoon focus:outline-none focus:ring-2 focus:ring-lagoon/15 disabled:bg-mist";
export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cx(fieldCls, "h-10", !/\bw-/.test(className || "") && "w-full", className)} {...p} />;
});
export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, ...p }, ref) {
  return <select ref={ref} className={cx(fieldCls, "h-10", !/\bw-/.test(className || "") && "w-full", className)} {...p} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={cx(fieldCls, "min-h-20 w-full", className)} {...p} />;
});

// ───────── Status badge ─────────
const STATUS: Record<string, string> = {
  confirmed: "bg-[#e3f2e8] text-leaf", completed: "bg-seaglass text-lagoon", checked_in: "bg-[#e0eefb] text-[#1f5d99]",
  pending_payment: "bg-[#fff1d6] text-[#8a5a00]", processing: "bg-[#fff1d6] text-[#8a5a00]", pending: "bg-[#fff1d6] text-[#8a5a00]", requested: "bg-[#fff1d6] text-[#8a5a00]", initiated: "bg-[#fff1d6] text-[#8a5a00]",
  payment_failed: "bg-[#fbe5e1] text-chili", failed: "bg-[#fbe5e1] text-chili", rejected: "bg-[#fbe5e1] text-chili", no_show: "bg-[#fbe5e1] text-chili",
  cancelled: "bg-[#eceff0] text-ink-soft", expired: "bg-[#eceff0] text-ink-soft", inactive: "bg-[#eceff0] text-ink-soft", refunded: "bg-seaglass text-lagoon", partially_refunded: "bg-seaglass text-lagoon",
  succeeded: "bg-[#e3f2e8] text-leaf", approved: "bg-[#e3f2e8] text-leaf", active: "bg-[#e3f2e8] text-leaf",
};
export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return <span className="text-ink-soft">—</span>;
  const label = status.replace(/_/g, " ");
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize", STATUS[status] || "bg-mist text-ink-soft")}>{label}</span>;
}

// ───────── Feedback states ─────────
export function Spinner({ label = "Loading" }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 py-16 text-ink-soft" role="status"><Loader2 className="h-5 w-5 animate-spin" /> {label}…</div>;
}
export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-lg bg-mist", className)} />;
}
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof ApiError ? error.message : "Something went wrong while loading this page.";
  return (
    <div className="rounded-2xl border border-[#f1c9c1] bg-[#fdf3f1] p-6 text-sm" role="alert">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-chili" />
        <div className="flex-1">
          <p className="font-semibold text-ink">{msg}</p>
          {error instanceof ApiError && error.requestId && <p className="mt-1 text-xs text-ink-soft">Reference for support: {error.requestId}</p>}
          {onRetry && <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>Try again</Button>}
        </div>
      </div>
    </div>
  );
}
export function EmptyState({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line px-6 py-14 text-center">
      {icon && <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-seaglass text-lagoon">{icon}</div>}
      <h3 className="text-lg font-semibold">{title}</h3>
      {children && <p className="mx-auto mt-1 max-w-md text-sm text-ink-soft">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

// ───────── Image with graceful fallback ─────────
export function SmartImage({ src, alt, className }: { src?: string | null; alt: string; className?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <div className={cx("flex items-center justify-center bg-gradient-to-br from-seaglass to-[#b9d6d1] text-lagoon/60", className)} aria-label={alt} role="img">
        <ImageOff className="h-7 w-7" />
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src!} alt={alt} className={cx("object-cover", className)} loading="lazy" onError={() => setFailedSrc(src)} />;
}

// ───────── Modal & drawer ─────────
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 pt-[8vh]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cx("w-full rounded-2xl bg-white shadow-2xl", wide ? "max-w-3xl" : "max-w-lg")} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-ink-soft hover:bg-mist" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="px-6 py-5">{children}</div>
      </div>
    </div>
  );
}
export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-ink/30" onMouseDown={onClose}>
      <aside role="dialog" aria-modal="true" aria-label={title} className="absolute right-0 top-0 flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-ink-soft hover:bg-mist" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </aside>
    </div>
  );
}

// ───────── Tabs ─────────
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: string; count?: number }[] }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-line" role="tablist">
      {items.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={cx("-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors", value === t.value ? "border-lagoon text-lagoon" : "border-transparent text-ink-soft hover:text-ink")}>
          {t.label}{t.count !== undefined && <span className="ml-1.5 rounded-full bg-mist px-1.5 text-xs text-ink-soft">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ───────── Stats & tables ─────────
export function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="border-l-2 border-seaglass pl-4">
      <div className="text-sm text-ink-soft">{label}</div>
      <div className="font-display text-[28px] font-semibold leading-tight">{value}</div>
      {sub && <div className="text-xs text-ink-soft">{sub}</div>}
    </div>
  );
}
export function Table({ head, children, empty }: { head: string[]; children: React.ReactNode; empty?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-white">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="bg-mist text-ink-soft">
          <tr>{head.map((h) => <th key={h} className="px-4 py-2.5 font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
      {empty && <p className="px-4 py-10 text-center text-sm text-ink-soft">Nothing matches these filters yet.</p>}
    </div>
  );
}

// ───────── Toasts ─────────
type Toast = { id: number; kind: "success" | "error"; text: string };
const ToastCtx = createContext<{ push: (kind: Toast["kind"], text: string) => void } | null>(null);
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast["kind"], text: string) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { id, kind, text }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={cx("rise pointer-events-auto flex max-w-sm items-start gap-2 rounded-xl px-4 py-3 text-sm font-medium shadow-lg", t.kind === "success" ? "bg-lagoon text-white" : "bg-chili text-white")}>
            {t.kind === "success" ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export function useToast() {
  const c = useContext(ToastCtx);
  if (!c) throw new Error("useToast outside provider");
  return { success: (t: string) => c.push("success", t), error: (e: unknown) => c.push("error", e instanceof ApiError ? e.message : typeof e === "string" ? e : "Something went wrong") };
}

export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : e ? "Something went wrong" : undefined);
export const fieldErrors = (e: unknown): Record<string, string> => {
  if (!(e instanceof ApiError) || !Array.isArray(e.details)) return {};
  return Object.fromEntries((e.details as { path: string; message: string }[]).map((d) => [d.path, d.message]));
};
