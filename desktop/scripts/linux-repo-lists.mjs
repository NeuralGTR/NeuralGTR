// What linux-repo.mjs checks and sorts of the lists that apt-ftparchive and createrepo_c write. Neither says anything of a package
// it left out, and a signed list without it looks as good as one with it.
import path from "node:path";

const field = (entry, name) => new RegExp(`^${name}: (.*)$`, "m").exec(entry)?.[1];

/** `programs`: the names a package may have. */
function same(kind, listed, files, programs) {
  const wrong = listed.filter((p) => !programs.includes(p.name) || !files.includes(p.file)).map((p) => `${p.file} (${p.name})`);
  const missing = files.filter((f) => !listed.some((p) => p.file === f));
  if (wrong.length || missing.length) throw new Error(`linux-repo: the ${kind} list ${[missing.length && `is without ${missing.join(", ")}`, wrong.length && `has ${wrong.join(", ")}`].filter(Boolean).join(" and ")}`);
}

/**
 * apt's list for each processor, from one of all packages. By what each package says of itself: `apt-ftparchive --arch` goes by
 * the end of the file's name, `_amd64.deb`, and passes over any other without a word.
 */
export function debLists(all, files, programs, processors) {
  const entries = all.split(/\n{2,}/).map((e) => e.trim()).filter(Boolean);
  same("apt", entries.map((e) => ({ name: field(e, "Package"), file: path.posix.basename(field(e, "Filename") ?? "") })), files, programs);
  const other = entries.filter((e) => ![...processors, "all"].includes(field(e, "Architecture")));
  if (other.length) throw new Error(`linux-repo: no list for ${other.map((e) => `${field(e, "Filename")} (${field(e, "Architecture")})`).join(", ")}`);
  return Object.fromEntries(processors.map((p) => [p, entries.filter((e) => [p, "all"].includes(field(e, "Architecture"))).map((e) => `${e}\n\n`).join("")]));
}

/** Throws unless dnf's list, `primary.xml`, has every package. */
export function checkRpms(primary, files, programs) {
  const listed = [...primary.matchAll(/<package type="rpm">([\s\S]*?)<\/package>/g)].map(([, p]) => ({ name: /<name>([^<]*)<\/name>/.exec(p)?.[1], file: /<location [^>]*href="([^"]*)"/.exec(p)?.[1] }));
  same("dnf", listed, files, programs);
}
