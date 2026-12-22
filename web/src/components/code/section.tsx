import type { ReactNode } from "react";

/** A titled block of the Inspector's overview. */
export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="border-b border-border px-4 py-4">
      <div className="mb-2.5 flex items-center gap-2">
        <h3 className="flex-1 text-xs font-medium tracking-wide text-muted uppercase">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
