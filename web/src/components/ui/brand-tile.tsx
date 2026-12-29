"use client";

import { useEffect, useState } from "react";

import type { ProviderKind } from "@/lib/models/providers";

import { MAKER_BRANDS, makerMark, PROVIDER_BRANDS, type Brand, type Mark } from "./brands";
import { PATHS } from "./provider-logos";

const marks = (paths: string[] | undefined): Mark | undefined => paths?.map((d) => ({ d }));

// The rest of the marks (brand-marks.ts) load the first time a tile shows (docs/product/web.md#loading-speed); until
// then a tile shows its colour alone.
type More = typeof import("./brand-marks");
let more: More | null = null;
let loading: Promise<More> | null = null;
function useMoreMarks(): More | null {
  const [m, setM] = useState(more);
  useEffect(() => {
    if (m) return;
    let live = true;
    (loading ??= import("./brand-marks").then((x) => (more = x))).then((x) => live && setM(x), () => undefined);
    return () => {
      live = false;
    };
  }, [m]);
  return m;
}

/** A tile: the mark on the brand's colour, or on a quiet tile; a service with no real mark shows a plain server. */
function Tile({ mark, brand, size, className, label }: { mark?: Mark; brand?: Brand; size: number; className: string; label?: string }) {
  const inner = Math.round(size * 0.5);
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center font-semibold ring-1 ring-foreground/10 ring-inset ${brand ? "" : "bg-surface text-foreground"} ${className}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), fontSize: Math.round(size * 0.3), ...(brand ? { background: brand.bg, color: brand.fg } : {}) }}
    >
      {mark ? (
        <svg width={inner} height={inner} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd">
          {mark.map((p) => (
            <path key={p.d} d={p.d} fillOpacity={p.o} />
          ))}
        </svg>
      ) : label ? (
        label
      ) : (
        <svg width={inner} height={inner} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" className="text-muted">
          <rect x="3.5" y="4" width="17" height="6.5" rx="1.5" />
          <rect x="3.5" y="13.5" width="17" height="6.5" rx="1.5" />
          <path d="M7.5 7.25h.01M7.5 16.75h.01" />
        </svg>
      )}
    </span>
  );
}

/**
 * A provider's or maker's mark on its brand colour, in a rounded square (the model picker, Settings → Models, the
 * running-models menu). Custom servers show `</>`; a service without a real mark shows a plain server, never a
 * letter that looks like a logo.
 */
export function BrandTile({ kind, maker, size = 36, className = "" }: { kind?: ProviderKind; maker?: string; name?: string; size?: number; className?: string }) {
  const m = useMoreMarks();
  const brand = (kind && PROVIDER_BRANDS[kind]) || (maker ? MAKER_BRANDS[maker] : undefined);
  const mark =
    (kind && (marks(PATHS[kind]) ?? m?.PROVIDER_MARKS[kind])) || (maker ? makerMark(maker, m ?? undefined) : undefined);
  return <Tile mark={mark} brand={mark || kind === "custom" ? brand : undefined} size={size} className={className} label={kind === "custom" ? "</>" : undefined} />;
}

/** A connector's mark (lib/connectors/directory.ts id) on its brand colour, in Settings → Connectors. */
export function ConnectorTile({ id, size = 36, className = "" }: { id: string; size?: number; className?: string }) {
  const c = useMoreMarks()?.CONNECTOR_MARKS[id];
  return <Tile mark={c?.mark} brand={c?.bg && c.fg ? { bg: c.bg, fg: c.fg } : undefined} size={size} className={className} />;
}
