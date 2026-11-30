"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button, Notice } from "@/components/account/ui";
import { Modal } from "@/components/ui/modal";
import { shareApi } from "@/lib/sharing/client";
import { REPORT_REASONS, type ReportReason } from "@/lib/sharing/types";

interface ReportDialogProps {
  open: boolean;
  onClose: () => void;
  /** A member reports with `chatId`; someone with a read-only link with `token`. */
  target: { chatId?: string; token?: string; messageId?: string };
}

/** Sends a report about a shared chat (or one message) to the admins (docs/product/sharing.md#moderation). */
export function ReportDialog({ open, onClose, target }: ReportDialogProps) {
  const t = useTranslations("share.reportDialog");
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const close = () => {
    onClose();
    setReason(null);
    setDetails("");
    setError(null);
    setSent(false);
  };
  return (
    <Modal open={open} onClose={close} title={target.messageId ? t("reportMessage") : t("reportChat")}>
      <div className="flex flex-col gap-4 px-6 pt-2 pb-6">
        {sent ? (
          <>
            <p className="text-sm leading-6">{t("thanksTheAdminsOf")}</p>
            <div className="flex justify-end">
              <Button variant="primary" onClick={close}>
                {t("done")}
              </Button>
            </div>
          </>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!reason) return;
              setBusy(true);
              setError(null);
              shareApi
                .report(target, reason, details)
                .then(() => setSent(true), (err: unknown) => setError(err instanceof Error ? err.message : String(err)))
                .finally(() => setBusy(false));
            }}
          >
            <p className="text-sm leading-6 text-muted">
              {t("whatIsWrongWith")} {target.messageId ? t("thisMessage") : t("thisChat")}{t("adminsSeeTheReported")}
            </p>
            <fieldset className="flex flex-col gap-1">
              <legend className="sr-only">{t("reason")}</legend>
              {(Object.keys(REPORT_REASONS) as ReportReason[]).map((r) => (
                <label key={r} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-hover">
                  <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="accent-[var(--accent)]" />
                  {REPORT_REASONS[r]}
                </label>
              ))}
            </fieldset>
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder={t("anythingTheAdminsShould")}
              aria-label={t("details")}
              className="w-full resize-none rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm outline-none focus:border-muted"
            />
            {error && <Notice>{error}</Notice>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                {t("cancel")}
              </Button>
              <Button type="submit" variant="primary" busy={busy} disabled={!reason}>
                {t("sendReport")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
