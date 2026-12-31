interface MetricCardProps {
  label: string;
  value: number | string;
  subtext?: string;
  accent?: "indigo" | "violet" | "amber" | "rose" | "emerald" | "zinc";
}

const ACCENT_STYLES: Record<
  NonNullable<MetricCardProps["accent"]>,
  { border: string; value: string; dot: string }
> = {
  indigo: {
    border: "border-indigo-500/25",
    value: "text-indigo-300",
    dot: "bg-indigo-400",
  },
  violet: {
    border: "border-violet-500/25",
    value: "text-violet-300",
    dot: "bg-violet-400",
  },
  amber: {
    border: "border-amber-500/25",
    value: "text-amber-300",
    dot: "bg-amber-400",
  },
  rose: {
    border: "border-rose-500/25",
    value: "text-rose-300",
    dot: "bg-rose-400",
  },
  emerald: {
    border: "border-emerald-500/25",
    value: "text-emerald-300",
    dot: "bg-emerald-400",
  },
  zinc: {
    border: "border-zinc-800",
    value: "text-zinc-100",
    dot: "bg-zinc-500",
  },
};

export function MetricCard({
  label,
  value,
  subtext,
  accent = "zinc",
}: MetricCardProps) {
  const styles = ACCENT_STYLES[accent];
  return (
    <div
      className={`rounded-xl border bg-zinc-900/60 p-4 backdrop-blur-sm ${styles.border}`}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
        <span className={`h-1.5 w-1.5 rounded-full ${styles.dot}`} />
        <span>{label}</span>
      </div>
      <div
        className={`mt-2 font-mono text-2xl font-semibold tracking-tight ${styles.value}`}
      >
        {value}
      </div>
      {subtext ? (
        <div className="mt-1 text-xs text-zinc-500">{subtext}</div>
      ) : null}
    </div>
  );
}
