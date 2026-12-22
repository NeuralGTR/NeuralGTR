"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { imageType } from "@/lib/documents/preview";

/** A file's bytes as an address an <img> can draw, let go when it leaves the page. */
function useBlobUrl(data: Uint8Array, mime: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: mime }));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address must be made and let go with the effect
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data, mime]);
  return url;
}

/** A picture from an untrusted file. Always an <img>: an SVG drawn by one can't run scripts or load anything. */
export function Picture({ data, mime, alt, className }: { data: Uint8Array; mime: string; alt: string; className?: string }) {
  const t = useTranslations("code.filePreview");
  const url = useBlobUrl(data, mime);
  const [broken, setBroken] = useState(false);
  if (broken) return <span className="text-sm text-muted">{t("unreadable")}</span>;
  // eslint-disable-next-line @next/next/no-img-element -- bytes in the page, nothing for next/image to fetch
  return url && <img src={url} alt={alt} draggable={false} onError={() => setBroken(true)} className={className} />;
}

export function PicturePreview({ data, path }: { data: Uint8Array; path: string }) {
  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <Picture data={data} mime={imageType(path) ?? ""} alt={path.split(/[/\\]/).pop() ?? path} className="max-w-full rounded-lg border border-border bg-white" />
    </div>
  );
}
