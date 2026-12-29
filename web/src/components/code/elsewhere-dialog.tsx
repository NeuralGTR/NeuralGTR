"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { input, secondaryBtn } from "@/components/chat/settings-controls";
import { CopyButton } from "@/components/ui/copy-button";
import { ArrowUpIcon, CheckIcon, CloseIcon, FolderIcon, MonitorIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { codeCall, desktopCall } from "@/lib/desktop/desktop-bridge";
import { comeBack, connectTo, projectsChanged, showElsewhere, useElsewhere } from "@/lib/elsewhere/link";
import type { LinkState, Trouble } from "@/lib/elsewhere/machine";
import type { ElsewhereChoices, FolderList } from "@/lib/elsewhere/protocol";
import { sshTarget, targetId, targetName, type Target } from "@/lib/elsewhere/target";

const primaryBtn = "min-h-11 rounded-full bg-foreground px-5 text-sm font-medium text-background disabled:opacity-50";
const row = "flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-hover";

/** Open on another computer: choose it, agree to what is installed, connect, and choose a folder there. */
export function ElsewhereDialog() {
  const t = useTranslations("code.elsewhere");
  const { target, link, on } = useElsewhere();
  const name = target ? targetName(target) : "";
  // Closing it while connecting stops that; once connected, it only closes.
  const close = () => (on ? showElsewhere(false) : comeBack());
  const step = !target || !link ? 0 : on ? 2 : 1;
  return (
    <Modal open onClose={close} title={on ? t("openFolderOn", { name }) : t("open")} className="w-[min(34rem,calc(100vw-2rem))]">
      <div className="flex flex-col gap-4 px-6 pt-2 pb-6">
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label={t("steps")}>
          {[t("stepComputer"), t("stepConnect"), t("stepFolder")].map((label, i) => (
            <li key={label} aria-current={i === step ? "step" : undefined} className={`flex items-center gap-1.5 ${i === step ? "font-medium text-foreground" : ""}`}>
              <span className="grid size-5 place-items-center rounded-full border border-current text-[0.65rem]">{i < step ? <CheckIcon size={11} /> : i + 1}</span>
              {label}
            </li>
          ))}
        </ol>
        {step === 0 && <Choose />}
        {step === 1 && target && link && <Connecting target={target} link={link} />}
        {step === 2 && <Folders name={name} onDone={() => showElsewhere(false)} />}
      </div>
    </Modal>
  );
}

function Choose() {
  const t = useTranslations("code.elsewhere");
  const [choices, setChoices] = useState<ElsewhereChoices | null>(null);
  const [typed, setTyped] = useState("");
  const [bad, setBad] = useState(false);
  const load = useCallback(() => {
    desktopCall<ElsewhereChoices>("elsewhere:choices").then(setChoices, () => setChoices({ recent: [], ssh: [], wsl: null }));
  }, []);
  useEffect(load, [load]);

  const recent = choices?.recent ?? [];
  const seen = new Set(recent.map(targetId));
  const ssh = (choices?.ssh ?? []).map((host): Target => ({ kind: "ssh", host })).filter((x) => !seen.has(targetId(x)));
  const wsl = (choices?.wsl ?? []).map((distro): Target => ({ kind: "wsl", distro })).filter((x) => !seen.has(targetId(x)));
  const group = (title: string, list: Target[], forget?: boolean) =>
    list.length > 0 && (
      <section>
        <h3 className="px-3 pb-1 text-xs font-medium text-muted">{title}</h3>
        {list.map((x) => (
          <div key={targetId(x)} className="flex items-center">
            <button type="button" onClick={() => void connectTo(x)} className={row}>
              <MonitorIcon size={16} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate font-medium">{x.kind === "ssh" ? `${x.host}${x.port ? `:${x.port}` : ""}` : x.distro}</span>
              <span className="shrink-0 text-xs text-muted">{x.kind === "wsl" ? t("wsl") : t("ssh")}</span>
            </button>
            {forget && (
              <button type="button" onClick={() => void desktopCall("elsewhere:forget", { target: x }).then(load)} aria-label={t("forget", { name: targetName(x) })} title={t("forget", { name: targetName(x) })} className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-hover hover:text-foreground">
                <CloseIcon size={14} />
              </button>
            )}
          </div>
        ))}
      </section>
    );

  return (
    <>
      <p className="text-sm leading-6 text-muted">{t("intro")}</p>
      <form
        className="flex gap-2 max-sm:flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          const to = sshTarget(typed);
          setBad(!to);
          if (to) void connectTo(to);
        }}
      >
        <input
          data-autofocus
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setBad(false);
          }}
          placeholder={t("addressPlaceholder")}
          aria-label={t("address")}
          aria-invalid={bad}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${input} min-h-11 min-w-0 flex-1`}
        />
        <button type="submit" disabled={!typed.trim()} className={primaryBtn}>
          {t("connect")}
        </button>
      </form>
      {bad && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t("badAddress")}
        </p>
      )}
      {choices === null ? (
        <p className="shimmer-text text-sm">{t("looking")}</p>
      ) : (
        <div className="-mx-3 flex max-h-[45dvh] flex-col gap-3 overflow-y-auto">
          {group(t("recent"), recent, true)}
          {group(t("wslHeading"), wsl)}
          {group(t("sshHeading"), ssh)}
          {!recent.length && !ssh.length && !wsl.length && <p className="px-3 text-sm text-muted">{t("noneFound")}</p>}
        </div>
      )}
    </>
  );
}

function Connecting({ target, link }: { target: Target; link: LinkState }) {
  const t = useTranslations("code.elsewhere");
  const name = targetName(target);
  const other = (
    <button type="button" onClick={() => comeBack(true)} className={`${secondaryBtn} min-h-11`}>
      {t("cancel")}
    </button>
  );
  if (link.status === "failed") return <Failed target={target} trouble={link.trouble} detail={link.detail} />;
  if (link.status === "asking") {
    const { plan } = link;
    return (
      <>
        <h3 className="font-medium">{t("installTitle", { name })}</h3>
        <p className="text-sm leading-6 text-muted">{t("installBody", { name })}</p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-xl border border-border p-4 text-sm">
          <dt className="text-muted">{t("what")}</dt>
          <dd>{t("whatValue", { version: plan.version, size: String(Math.max(1, Math.round(plan.size / 1e6))) })}</dd>
          <dt className="text-muted">{t("where")}</dt>
          <dd className="font-mono text-xs leading-5 break-all">{plan.dir}</dd>
          <dt className="text-muted">{t("runsWith")}</dt>
          <dd>{t("runsWithValue", { node: plan.node })}</dd>
        </dl>
        <div className="flex flex-wrap justify-end gap-2">
          {other}
          <button type="button" onClick={() => void desktopCall("elsewhere:install").catch(() => undefined)} className={primaryBtn}>
            {t("install")}
          </button>
        </div>
      </>
    );
  }
  const part = link.status === "installing" ? Math.round((100 * link.sent) / link.plan.size) : null;
  return (
    <div aria-live="polite" className="flex flex-col gap-3">
      <p className="shimmer-text font-medium">{part !== null ? t("installing", { name }) : link.status === "starting" || link.status === "live" ? t("starting", { name }) : t("connecting", { name })}</p>
      {part !== null && (
        <div role="progressbar" aria-valuenow={part} aria-valuemin={0} aria-valuemax={100} aria-label={t("installing", { name })} className="h-1.5 overflow-hidden rounded-full bg-hover">
          <div className="h-full rounded-full bg-foreground transition-[width]" style={{ width: `${part}%` }} />
        </div>
      )}
      <div className="flex justify-end">{other}</div>
    </div>
  );
}

function Failed({ target, trouble, detail }: { target: Target; trouble: Trouble; detail: string }) {
  const t = useTranslations("code.elsewhere");
  const name = targetName(target);
  const why = (): string => {
    switch (trouble) {
      case "host-key":
        return t("hostKey", { name });
      case "host-key-changed":
        return t("hostKeyChanged", { name });
      case "sign-in":
        return t("signIn", { name });
      case "unreachable":
        return t("unreachable", { name });
      case "no-node":
        return t("noNode", { name });
      case "old-node":
        return t("oldNode", { name, version: detail });
      case "unsupported":
        return t("unsupported", { name });
      case "no-program":
        return target.kind === "wsl" ? t("noWsl") : t("noSsh");
      case "install":
        return t("installFailed", { name });
      case "stopped":
      case "other":
        return t("other", { name });
    }
  };
  // Only a person can say that a key is the right one, or type a password: with their own ssh, in a terminal.
  const command = target.kind === "ssh" && (trouble === "host-key" || trouble === "sign-in") ? `ssh ${target.port ? `-p ${target.port} ` : ""}${target.host}` : null;
  return (
    <>
      <div role="alert" className="flex flex-col gap-2">
        <h3 className="font-medium">{t("failedTitle", { name })}</h3>
        <p className="text-sm leading-6 text-muted">{why()}</p>
        {detail && trouble !== "old-node" && <p className="rounded-lg bg-surface px-3 py-2 font-mono text-xs break-words text-muted">{detail}</p>}
      </div>
      {command && <Command text={command} />}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => comeBack(true)} className={`${secondaryBtn} min-h-11`}>
          {t("another")}
        </button>
        <button type="button" onClick={() => void connectTo(target)} className={primaryBtn}>
          {t("tryAgain")}
        </button>
      </div>
    </>
  );
}

function Command({ text }: { text: string }) {
  const t = useTranslations("code.elsewhere");
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border bg-surface py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 overflow-x-auto text-xs whitespace-nowrap">{text}</code>
      <CopyButton text={text} label={t("copy")} className="size-9 shrink-0 justify-center rounded-lg text-muted hover:text-foreground" />
    </div>
  );
}

type Listing = { status: "loading" } | { status: "error"; error: string; at: string } | { status: "ready"; list: FolderList };

function Folders({ name, onDone }: { name: string; onDone: () => void }) {
  const t = useTranslations("code.elsewhere");
  const [at, setAt] = useState("~");
  const [typed, setTyped] = useState("~");
  const [shown, setShown] = useState<Listing>({ status: "loading" });
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<{ none: boolean; command: string } | null>(null);

  const go = (path: string) => {
    setShown({ status: "loading" });
    setError(null);
    setAt(path);
  };
  useEffect(() => {
    let live = true;
    desktopCall<FolderList>("elsewhere:look", { path: at }).then(
      (list) => {
        if (!live) return;
        setShown({ status: "ready", list });
        setTyped(list.path);
      },
      (e: unknown) => live && setShown({ status: "error", error: e instanceof Error ? e.message : String(e), at }),
    );
    return () => {
      live = false;
    };
  }, [at]);
  // Models come from that computer: without any, the agent there can't work, and only a terminal can add them.
  useEffect(() => {
    let live = true;
    void Promise.all([codeCall<unknown[]>("code:models").catch(() => []), desktopCall<string>("elsewhere:command", { what: "models" }).catch(() => "")]).then(([list, command]) => live && setModels({ none: !list?.length, command }));
    return () => {
      live = false;
    };
  }, []);

  const list = shown.status === "ready" ? shown.list : null;
  const join = (dir: string, child: string) => `${dir.replace(/\/$/, "")}/${child}`;
  const open = async () => {
    if (!list) return;
    setOpening(true);
    setError(null);
    try {
      const made = await desktopCall<{ id: string } | null>("elsewhere:open-folder", { path: list.path });
      if (made) {
        projectsChanged();
        return onDone();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setOpening(false);
  };

  return (
    <>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          go(typed.trim() || "~");
        }}
      >
        <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t("folderPath")} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={`${input} min-h-11 min-w-0 flex-1 font-mono text-xs`} />
        <button type="submit" className={`${secondaryBtn} min-h-11`}>
          {t("go")}
        </button>
      </form>
      <div className="h-[min(18rem,38dvh)] overflow-y-auto rounded-xl border border-border p-1" aria-busy={shown.status === "loading"}>
        {shown.status === "loading" && <p className="shimmer-text px-3 py-3 text-sm">{t("loadingFolders")}</p>}
        {shown.status === "error" && (
          <div role="alert" className="flex flex-col items-start gap-2 px-3 py-3 text-sm">
            <p>{shown.error}</p>
            <button type="button" onClick={() => go("~")} className={secondaryBtn}>
              {t("homeFolder")}
            </button>
          </div>
        )}
        {list && (
          <>
            {list.parent && (
              <button type="button" onClick={() => go(list.parent!)} className={`${row} text-muted`}>
                <ArrowUpIcon size={16} className="shrink-0" /> {t("up")}
              </button>
            )}
            {list.folders.map((f) => (
              <button key={f} type="button" onClick={() => go(join(list.path, f))} className={row}>
                <FolderIcon size={16} className="shrink-0" />
                <span className="min-w-0 truncate">{f}</span>
              </button>
            ))}
            {!list.folders.length && <p className="px-3 py-2 text-sm text-muted">{t("noFolders")}</p>}
            {list.more && <p className="px-3 py-2 text-xs text-muted">{t("moreFolders")}</p>}
          </>
        )}
      </div>
      {models?.none && (
        <div className="flex flex-col gap-2 rounded-xl border border-border p-3 text-sm">
          <p className="font-medium">{t("noModels", { name })}</p>
          <p className="text-muted">{t("noModelsBody", { name })}</p>
          {models.command && <Command text={models.command} />}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" onClick={onDone} className={`${secondaryBtn} min-h-11`}>
          {t("notNow")}
        </button>
        <button type="button" disabled={!list || list.path === list.home || opening} onClick={() => void open()} className={primaryBtn}>
          {list && list.path !== list.home ? t("openThis", { folder: list.path.split("/").pop() || list.path }) : t("chooseFolder")}
        </button>
      </div>
    </>
  );
}
