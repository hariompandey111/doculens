"use client";

import { AlertCircle, Loader2 } from "lucide-react";
import { forwardRef, useEffect, useState } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary:
    "bg-iris-600 text-white shadow-[0_1px_0_rgb(255_255_255/0.2)_inset,0_1px_2px_rgb(42_31_115/0.3)] hover:bg-iris-700 active:translate-y-px",
  secondary: "bg-white text-ink-900 ring-1 ring-ink-200 shadow-soft hover:ring-ink-300 hover:bg-ink-50",
  ghost: "text-ink-700 hover:bg-ink-100 hover:text-ink-950",
  danger: "bg-white text-red-700 ring-1 ring-red-200 hover:bg-red-50 hover:ring-red-300",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-2.5 text-[13px] gap-1.5 rounded-lg",
  md: "h-9 px-3.5 text-sm gap-2 rounded-xl",
  lg: "h-11 px-5 text-[15px] gap-2 rounded-xl",
};

export const Button = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean }
>(function Button({ variant = "secondary", size = "md", loading, className = "", children, disabled, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition duration-150 outline-none focus-visible:shadow-glow disabled:pointer-events-none disabled:opacity-45 ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

export const inputClass =
  "w-full rounded-xl border-0 bg-white px-3.5 py-2.5 text-sm text-ink-950 shadow-soft ring-1 ring-ink-200 outline-none transition placeholder:text-ink-400 hover:ring-ink-300 focus:ring-2 focus:ring-iris-500";

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-ink-700">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-ink-500">{hint}</span>}
    </label>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="flex animate-fade items-start gap-2 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 ring-1 ring-red-200/70">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

const tones = {
  neutral: "bg-ink-100 text-ink-700 ring-ink-200",
  good: "bg-emerald-50 text-emerald-800 ring-emerald-200/80",
  warn: "bg-amber-50 text-amber-900 ring-amber-200/80",
  bad: "bg-red-50 text-red-800 ring-red-200/80",
  iris: "bg-iris-50 text-iris-700 ring-iris-200/80",
};
const dots = { neutral: "bg-ink-400", good: "bg-emerald-500", warn: "bg-amber-500", bad: "bg-red-500", iris: "bg-iris-500" };

export function Badge({
  tone = "neutral",
  dot,
  pulse,
  icon,
  children,
}: {
  tone?: keyof typeof tones;
  dot?: boolean;
  pulse?: boolean;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ${tones[tone]}`}>
      {dot && (
        <span className="relative flex size-1.5">
          {pulse && <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 ${dots[tone]}`} />}
          <span className={`relative inline-flex size-1.5 rounded-full ${dots[tone]}`} />
        </span>
      )}
      {icon}
      {children}
    </span>
  );
}

export function Tag({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex rounded-md bg-ink-100 px-2 py-0.5 text-xs text-ink-700">{children}</span>;
}

export function Card({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`rounded-2xl bg-white shadow-soft ring-1 ring-ink-200/70 ${className}`}>{children}</div>;
}

export function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 animate-dot rounded-full bg-iris-500" style={{ animationDelay: `${i * 0.16}s` }} />
      ))}
    </span>
  );
}

/** A destructive button that asks for a second click instead of a browser dialog. */
export function ConfirmButton({ label, confirmLabel, onConfirm, icon }: { label: string; confirmLabel: string; onConfirm: () => void; icon?: React.ReactNode }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      size="sm"
      variant={armed ? "danger" : "ghost"}
      className={armed ? "" : "hover:!bg-red-50 hover:!text-red-700"}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {icon}
      {armed ? confirmLabel : label}
    </Button>
  );
}
