"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { TrashIcon } from "@/components/ui/icons";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import { api } from "@/lib/accounts/client";
import type { AccountConnection } from "@/lib/models/providers";
import { DEFAULT_MODEL_SHARE, modelShareLink, type JoinedModelShare, type OwnedModelShare } from "@/lib/sharing/model-shares";

import { input, secondaryBtn } from "./settings-controls";

const card = "flex flex-col gap-3 rounded-2xl border border-border bg-background px-4 py-4";
const iconBtn = "flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-danger sm:size-9";

/**
 * Settings → Models → Shared (docs/product/sharing.md#shared-models): share one of the account's connections with other
 * people by an invite link, with a daily limit each, see who is in and how much they used today, and the shares you are
 * in yourself. The server keeps and enforces everything; this only asks.
 */
export function SharedModelsSettings({ connections, onModelsChanged }: { connections: AccountConnection[]; onModelsChanged: () => void }) {
  const t = useTranslations("settings.sharedModels");
  const [owned, setOwned] = useState<OwnedModelShare[] | null>(null);
  const [joined, setJoined] = useState<JoinedModelShare[]>([]);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  // Links others open point at the service, never at the desktop app's own address.
  const base = useDesktopAccount().account?.server || (typeof window === "undefined" ? "" : window.location.origin);

  const load = useCallback(
    () =>
      api<{ owned: OwnedModelShare[]; joined: JoinedModelShare[] }>("/api/model-shares").then((r) => {
        setOwned(r.owned);
        setJoined(r.joined);
      }, fail),
    [],
  );
  useEffect(() => void load(), [load]);

  const act = (p: Promise<unknown>, models = false) => {
    setError(null);
    void p.then(() => {
      void load();
      if (models) onModelsChanged();
    }, fail);
  };

  if (!owned) return error ? <p className="text-sm text-danger">{error}</p> : <p className="text-sm text-muted">{t("loading")}</p>;
  const shareable = connections.filter((c) => !owned.some((s) => s.connection === c.id));
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm leading-5 text-muted">{t("intro")}</p>
      <section className="flex flex-col gap-2">
        <h3 className="px-1 text-sm font-semibold">{t("yours")}</h3>
        {owned.map((s) => (
          <OwnedShare key={s.id} share={s} base={base} onAct={act} />
        ))}
        {shareable.length ? (
          <NewShare connections={shareable} onCreate={(body) => act(api("/api/model-shares", { body }))} />
        ) : (
          !owned.length && <p className="px-1 text-sm text-muted">{t("addFirst")}</p>
        )}
      </section>
      {joined.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="px-1 text-sm font-semibold">{t("joined")}</h3>
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-background">
            {joined.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate text-sm font-medium">{s.name}</p>
                  <p className="text-xs text-muted">
                    {t("joinedLine", {
                      owner: s.owner,
                      count: s.models.length,
                    })}{" "}
                    · {s.perDay ? t("usedOf", { used: s.usedToday, perDay: s.perDay }) : t("usedAny", { used: s.usedToday })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    window.confirm(t("confirmLeave", { name: s.name })) &&
                    act(api(`/api/model-shares/members?share=${encodeURIComponent(s.id)}`, { method: "DELETE" }), true)
                  }
                  className={secondaryBtn}
                >
                  {t("leave")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function OwnedShare({ share: s, base, onAct }: { share: OwnedModelShare; base: string; onAct: (p: Promise<unknown>) => void }) {
  const t = useTranslations("settings.sharedModels");
  const patch = (body: Record<string, unknown>) =>
    onAct(
      api("/api/model-shares", {
        method: "PATCH",
        body: { id: s.id, ...body },
      }),
    );
  return (
    <div className={card}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{s.name}</p>
          <p className="text-xs text-muted">
            {t("ownedLine", {
              connection: s.connectionLabel,
              count: s.models.length,
              people: s.members.length,
              max: s.maxMembers,
            })}
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            window.confirm(t("confirmDelete", { name: s.name })) &&
            onAct(
              api(`/api/model-shares?id=${encodeURIComponent(s.id)}`, {
                method: "DELETE",
              }),
            )
          }
          aria-label={t("delete", { name: s.name })}
          title={t("delete", { name: s.name })}
          className={iconBtn}
        >
          <TrashIcon size={15} />
        </button>
      </div>
      <label className="flex items-center gap-2 text-xs text-muted">
        {t("perDay")}
        <input
          type="number"
          min={0}
          defaultValue={s.perDay}
          onBlur={(e) => {
            const perDay = Math.max(0, Math.floor(Number(e.target.value) || 0));
            if (perDay !== s.perDay) patch({ perDay });
          }}
          className={`${input} w-28`}
        />
      </label>
      {s.token ? (
        <div className="flex flex-wrap items-center gap-2">
          <CopyButton text={modelShareLink(base, s.token)} label={t("copyLink")} showText />
          <button type="button" onClick={() => window.confirm(t("confirmNewLink")) && patch({ link: "new" })} className={secondaryBtn}>
            {t("newLink")}
          </button>
          <button type="button" onClick={() => patch({ link: "off" })} className={secondaryBtn}>
            {t("linkOff")}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => patch({ link: "new" })} className={`${secondaryBtn} self-start`}>
          {t("linkOn")}
        </button>
      )}
      {s.members.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border">
          {s.members.map((m) => (
            <li key={m.id} className="flex min-h-11 items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{m.name}</p>
                <p className="truncate text-xs text-muted">
                  {m.email} · {s.perDay ? t("usedOf", { used: m.usedToday, perDay: s.perDay }) : t("usedAny", { used: m.usedToday })}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  window.confirm(t("confirmRemove", { name: m.name })) &&
                  onAct(api(`/api/model-shares/members?share=${encodeURIComponent(s.id)}&user=${encodeURIComponent(m.id)}`, { method: "DELETE" }))
                }
                aria-label={t("remove", { name: m.name })}
                title={t("remove", { name: m.name })}
                className={iconBtn}
              >
                <TrashIcon size={15} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">{t("nobody")}</p>
      )}
    </div>
  );
}

function NewShare({ connections, onCreate }: { connections: AccountConnection[]; onCreate: (body: Record<string, unknown>) => void }) {
  const t = useTranslations("settings.sharedModels");
  const [connection, setConnection] = useState(connections[0]?.id ?? "");
  const [name, setName] = useState("");
  const [models, setModels] = useState("");
  const [perDay, setPerDay] = useState(DEFAULT_MODEL_SHARE.perDay);
  const [maxMembers, setMaxMembers] = useState(DEFAULT_MODEL_SHARE.maxMembers);
  const conn = connections.find((c) => c.id === connection) ?? connections[0];
  // A connection that lists its models offers them; otherwise the owner names the ones to share.
  const list = models.trim()
    ? models
        .split(/[\n,]/)
        .map((m) => m.trim())
        .filter(Boolean)
    : (conn?.models ?? []);
  return (
    <form
      className={`${card} bg-surface`}
      onSubmit={(e) => {
        e.preventDefault();
        if (conn && name.trim() && list.length)
          onCreate({
            connection: conn.id,
            name: name.trim(),
            models: list,
            perDay,
            maxMembers,
          });
      }}
    >
      <h4 className="text-sm font-semibold">{t("newTitle")}</h4>
      <label className="flex flex-col gap-1 text-xs text-muted">
        {t("connection")}
        <select value={conn?.id ?? ""} onChange={(e) => setConnection(e.target.value)} className={input}>
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        {t("name")}
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={t("namePlaceholder")} className={input} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        {t("models")}
        <textarea
          value={models}
          onChange={(e) => setModels(e.target.value)}
          rows={2}
          placeholder={conn?.models.join(", ") || t("modelsPlaceholder")}
          className={input}
        />
        <span>{t("modelsHint")}</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <label className="flex min-w-32 flex-1 flex-col gap-1 text-xs text-muted">
          {t("perDay")}
          <input type="number" min={0} value={perDay} onChange={(e) => setPerDay(Math.max(0, Math.floor(Number(e.target.value) || 0)))} className={input} />
        </label>
        <label className="flex min-w-32 flex-1 flex-col gap-1 text-xs text-muted">
          {t("maxMembers")}
          <input
            type="number"
            min={1}
            value={maxMembers}
            onChange={(e) => setMaxMembers(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
            className={input}
          />
        </label>
      </div>
      <p className="text-xs leading-5 text-muted">{t("costNote")}</p>
      <button type="submit" disabled={!conn || !name.trim() || !list.length} className={`${secondaryBtn} self-start bg-background disabled:opacity-50`}>
        {t("create")}
      </button>
    </form>
  );
}
