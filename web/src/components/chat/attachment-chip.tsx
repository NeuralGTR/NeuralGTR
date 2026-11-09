import { CloseIcon, FileIcon } from "@/components/ui/icons";
import { formatBytes } from "@/lib/attachments";
import type { Attachment } from "@/types/chat";

interface AttachmentChipProps {
  attachment: Pick<Attachment, "name" | "size" | "kind" | "truncated">;
  onRemove?: () => void;
}

export function AttachmentChip({ attachment, onRemove }: AttachmentChipProps) {
  const kind = attachment.kind === "pdf" ? "PDF" : (attachment.name.split(".").pop()?.toUpperCase().slice(0, 4) ?? "TXT");
  return (
    <span className="group/chip relative inline-flex max-w-64 items-center gap-2.5 rounded-xl border border-border bg-background py-1.5 pr-3 pl-1.5 text-left">
      <span
        aria-hidden
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white ${
          attachment.kind === "pdf" ? "bg-accent" : "bg-neutral-500"
        }`}
      >
        <FileIcon size={16} />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-[13px] font-medium">{attachment.name}</span>
        <span className="truncate text-[11px] text-muted">
          {kind} · {formatBytes(attachment.size)}
          {attachment.truncated ? " · truncated" : ""}
        </span>
      </span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${attachment.name}`}
          className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-background text-muted shadow-sm hover:text-foreground"
        >
          <CloseIcon size={11} />
        </button>
      )}
    </span>
  );
}
