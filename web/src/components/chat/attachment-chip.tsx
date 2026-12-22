import { useTranslations } from "next-intl";
import { CloseIcon, FileIcon, VideoIcon } from "@/components/ui/icons";
import { formatBytes } from "@/lib/chat/attachments";
import type { Attachment } from "@/types/chat";

interface AttachmentChipProps {
  attachment: Pick<Attachment, "name" | "size" | "kind" | "truncated" | "full" | "dataUrl" | "path" | "duration">;
  onRemove?: () => void;
  /** In a message box, a picture's own name shows under it, and a click writes it into the message (`@name`). */
  onMention?: () => void;
}

export function AttachmentChip({ attachment, onRemove, onMention }: AttachmentChipProps) {
  const t = useTranslations("chat.attachmentChip");
  if (attachment.kind === "image" && attachment.dataUrl) {
    return (
      <span className="relative inline-flex">
        {onMention ? (
          <button type="button" onClick={onMention} title={t("mention", { name: attachment.name })} className="flex w-20 flex-col items-center gap-1 text-[11px] leading-tight text-muted hover:text-foreground">
            {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL, nothing to optimize */}
            <img src={attachment.dataUrl} alt="" className="h-16 w-20 rounded-2xl border border-border object-cover" />
            <span className="w-full truncate">{attachment.name}</span>
          </button>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- a local data URL, nothing to optimize
          <img src={attachment.dataUrl} alt={attachment.name} title={attachment.name} className="h-16 w-16 rounded-2xl border border-border object-cover" />
        )}
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={t("remove", { name: attachment.name })}
            className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-background text-muted shadow-sm hover:text-foreground"
          >
            <CloseIcon size={11} />
          </button>
        )}
      </span>
    );
  }
  const video = attachment.kind === "video";
  const kind = video
    ? t("video", { length: attachment.duration ? `${Math.floor(attachment.duration / 60)}:${String(attachment.duration % 60).padStart(2, "0")}` : "none" })
    : attachment.kind === "pdf"
      ? "PDF"
      : (attachment.name.split(".").pop()?.toUpperCase().slice(0, 4) ?? "TXT");
  return (
    <span className="group/chip relative inline-flex max-w-64 items-center gap-2.5 rounded-2xl border border-border bg-background py-1.5 pr-3.5 pl-1.5 text-left">
      <span
        aria-hidden
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
          attachment.kind === "pdf" || video ? "bg-accent-soft text-accent-ink" : "bg-surface text-muted"
        }`}
      >
        {video ? <VideoIcon size={16} /> : <FileIcon size={16} />}
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-[13px] font-medium" title={attachment.path}>
          {attachment.name}
        </span>
        <span className="truncate text-[11px] text-muted">
          {kind} · {formatBytes(attachment.size)}
          {/* A cut-off file whose whole text this browser kept is still searched in full. */}
          {attachment.truncated && !attachment.full ? t("truncated") : ""}
        </span>
      </span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={t("remove", { name: attachment.name })}
          className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-background text-muted shadow-sm hover:text-foreground"
        >
          <CloseIcon size={11} />
        </button>
      )}
    </span>
  );
}
