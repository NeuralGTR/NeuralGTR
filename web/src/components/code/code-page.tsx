import Link from "next/link";

import { ArrowLeftIcon, CodeIcon, MonitorIcon } from "@/components/ui/icons";

/**
 * The web app's Code page (sidebar -> Code). The coding agent runs in NeuralGTR Desktop, on the user's own
 * computer (docs/product/desktop.md); until the app is released this page explains it. Only claims that are true
 * today or clearly marked as coming (docs/product/direction.md).
 */

const STEPS = [
  { title: "Download NeuralGTR for Mac", body: "One app with your chats and Code side by side. Windows and Linux come later." },
  { title: "Open a project", body: "Pick a folder on your computer, or start without one and it makes a new folder for you. The agent only works inside the project." },
  { title: "Describe the task", body: "Fix a bug, add a feature, write tests. It plans, edits files, runs your commands and tests, and shows every change as a diff." },
  { title: "Review and ship", body: "Accept or undo changes, rewind to any checkpoint, then commit or open a pull request with your own git setup." },
];

const FEATURES = [
  { title: "Your code stays on your computer", body: "The agent runs locally. Code goes to a model only when you send a task, and only to the model you picked." },
  { title: "Any model", body: "Hosted GTR, your own provider keys, or a local model running on your machine." },
  { title: "You stay in control", body: "It asks before running commands or editing files, and can run commands in a sandbox limited to your project." },
  { title: "Built for real work", body: "Plan mode, parallel sessions, a terminal, test runs, project instructions (AGENTS.md), git and pull requests." },
];

/** `embedded`: inside the app's shell (the sidebar is there), so no page frame or back link. */
export function CodePage({ embedded = false }: { embedded?: boolean }) {
  const Root = embedded ? "div" : "main";
  return (
    <Root className={embedded ? "text-foreground" : "min-h-dvh bg-background text-foreground"}>
      <div className={`mx-auto w-full max-w-3xl px-4 pb-16 sm:px-6 ${embedded ? "" : "pt-6"}`}>
        {!embedded && (
          <Link href="/" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground">
            <ArrowLeftIcon size={16} />
            Back to chats
          </Link>
        )}

        <header className={`${embedded ? "mt-2" : "mt-8"} flex flex-col items-start gap-4`}>
          <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-surface">
            <CodeIcon size={24} />
          </span>
          <h1 className="text-3xl font-semibold tracking-tight">NeuralGTR Code</h1>
          <p className="max-w-xl text-base text-muted">
            A coding agent that works on your own computer. Give it a task and it reads your project, edits files, runs your tests and prepares the commit. It
            comes with NeuralGTR Desktop.
          </p>
        </header>

        <section className="mt-8 flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 sm:flex-row sm:items-center">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-background">
            <MonitorIcon size={22} />
          </span>
          <div className="flex-1">
            <h2 className="font-medium">NeuralGTR for Mac</h2>
            <p className="mt-1 text-sm text-muted">Free. Requires macOS on Apple silicon or Intel.</p>
          </div>
          <button
            type="button"
            disabled
            className="min-h-11 w-full cursor-not-allowed rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground opacity-50 sm:w-auto"
          >
            Coming soon
          </button>
        </section>

        <section className="mt-12">
          <h2 className="text-lg font-semibold">How it works</h2>
          <ol className="mt-4 flex flex-col gap-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-4 rounded-xl border border-border p-4">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface text-sm font-medium">{i + 1}</span>
                <div>
                  <h3 className="font-medium">{s.title}</h3>
                  <p className="mt-1 text-sm text-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="mt-12">
          <h2 className="text-lg font-semibold">Why NeuralGTR Code</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-xl border border-border p-4">
                <h3 className="font-medium">{f.title}</h3>
                <p className="mt-1 text-sm text-muted">{f.body}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Root>
  );
}
