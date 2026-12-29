"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer } from "react";

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { contentOf, readFormMessage, transition, type FormAction, type McpFormField, type Values } from "@/lib/tools/mcp-form-machine";
import { input, secondaryBtn } from "@/components/chat/settings-controls";
import { Modal } from "@/components/ui/modal";

const primaryBtn = "rounded-full bg-foreground px-4 py-2 text-sm font-medium whitespace-nowrap text-background disabled:opacity-50";

/**
 * An MCP server's input form (elicitation, docs/product/code.md#input-forms-from-mcp-servers), in the desktop app:
 * a server asks for something while one of its tools runs, and the answer goes back to it. Mounted once in the app.
 */
export function McpFormDialog() {
  const t = useTranslations("chat.mcpFormDialog");
  const [state, dispatch] = useReducer(transition, { status: "idle" });

  useEffect(() => onDesktopEvent("mcp:form", (data) => {
    const ev = readFormMessage(data);
    if (ev) dispatch(ev);
  }), []);

  useEffect(() => {
    if (state.status !== "sending") return;
    const { form, values, action } = state;
    void desktopCall("mcp:form-answer", { id: form.id, action, ...(action === "accept" ? { content: contentOf(form, values) } : {}) }).then(
      () => dispatch({ type: "sent", id: form.id }),
      (e: unknown) => dispatch({ type: "failed", id: form.id, error: (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "") }),
    );
  }, [state]);

  if (state.status === "idle") return null;
  const { form, values } = state;
  const busy = state.status === "sending";
  const send = (action: FormAction) => dispatch({ type: "send", action });

  return (
    <Modal open onClose={() => !busy && send("cancel")} title={t("asks", { server: form.server })} className="w-[min(32rem,calc(100vw-2rem))]">
      <form
        className="flex flex-col gap-3 overflow-y-auto px-6 pt-2 pb-6"
        onSubmit={(e) => {
          e.preventDefault();
          send("accept");
        }}
      >
        <p className="text-sm whitespace-pre-wrap">{form.message}</p>
        <p className="text-xs text-muted">
          {t("theMcpServerAsks", { server: form.server })}
        </p>
        {form.fields.map((f, i) => (
          <Field key={f.name} field={f} value={values[f.name]} first={i === 0} onChange={(value) => dispatch({ type: "edit", name: f.name, value })} />
        ))}
        {state.status === "open" && state.error && (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" className={secondaryBtn} disabled={busy} onClick={() => send("decline")}>
            {t("decline")}
          </button>
          <button type="submit" className={primaryBtn} disabled={busy}>
            {t("send")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Field({ field: f, value, first, onChange }: { field: McpFormField; value: Values[string] | undefined; first: boolean; onChange: (v: string | boolean) => void }) {
  const t = useTranslations("chat.mcpFormDialog");
  const label = f.required ? f.title : t("optional", { field: f.title });
  const hint = f.description && <span className="text-xs font-normal text-muted">{f.description}</span>;
  if (f.type === "boolean")
    return (
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 size-4" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        <span className="flex flex-col">
          {label}
          {hint}
        </span>
      </label>
    );
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      {hint}
      {f.options ? (
        <select className={input} value={String(value ?? "")} required={f.required} onChange={(e) => onChange(e.target.value)} data-autofocus={first || undefined}>
          {!f.required && <option value="">{t("none")}</option>}
          {f.required && !value && <option value="">{t("pickOne")}</option>}
          {f.options.map((o, i) => (
            <option key={o} value={o}>
              {f.labels?.[i] ?? o}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={input}
          data-autofocus={first || undefined}
          required={f.required}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          type={f.type === "string" ? (f.format === "email" ? "email" : f.format === "uri" ? "url" : f.format === "date" ? "date" : f.format === "date-time" ? "datetime-local" : "text") : "number"}
          step={f.type === "integer" ? 1 : f.type === "number" ? "any" : undefined}
          min={f.type !== "string" ? f.min : undefined}
          max={f.type !== "string" ? f.max : undefined}
          minLength={f.type === "string" ? f.min : undefined}
          maxLength={f.type === "string" ? f.max : undefined}
        />
      )}
    </label>
  );
}
