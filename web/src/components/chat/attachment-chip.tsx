import { formatBytes } from "@/lib/attachments";
import type { Attachment } from "@/types/chat";

interface AttachmentChipProps {
  attachment: Pick<Attachment, "name" | "size" | "kind" | "truncated">;
  onRemove?: () => void;
  tone?: "default" | "accent";
}

export function AttachmentChip({ attachment, onRemove, tone = "default" }: AttachmentChipProps) {
  const colors = tone === "accent" ? "border-accent-foreground/30 text-accent-foreground" : "border-border text-foreground bg-background";
  return (
    <span className={`inline-flex max-w-full items-center gap-2 rounded-lg border px-2.5 py-1 text-xs ${colors}`}>
      <span aria-hidden className="font-mono text-[10px] uppercase opacity-70">
        {attachment.kind === "pdf" ? "PDF" : "TXT"}
      </span>
      <span className="truncate font-medium">{attachment.name}</span>
      <span className="shrink-0 opacity-60">
        {formatBytes(attachment.size)}
        {attachment.truncated ? " · truncated" : ""}
      </span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${attachment.name}`} className="shrink-0 opacity-60 hover:opacity-100">
          ×
        </button>
      )}
    </span>
  );
}
