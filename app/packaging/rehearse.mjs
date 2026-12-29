// For the rehearsal of a release (docs/product/desktop-core.md#a-rehearsal, .github/workflows/native-rehearsal.yml):
//   node app/packaging/rehearse.mjs certificate <folder>                      for the names below, from an authority made here
//   node app/packaging/rehearse.mjs collect <packages> <own> <to> <version>   every package a release has, under that version's name
//   node app/packaging/rehearse.mjs serve <release> <folder of the certificate> <version> <releases.json> <state>
// `serve` stands in for GitHub and in front of the website, for a computer whose hosts file sends their names to itself: the files of a release that
// isn't there, GitHub's list with it in front of the real ones, and the website that runs on port 3000. The file <state> says what the release is:
// draft, prerelease or published.
import { execFileSync } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const HOSTS = ["github.com", "api.github.com", "neuralgtr.com"];
const REPOSITORY = "/NeuralGTR/NeuralGTR";
const PACKAGES = { macos: ["dmg", "zip"], windows: ["exe"], linux: ["deb", "rpm", "AppImage", "tar.xz", "flatpak", "snap"] };

function certificate(folder) {
  mkdirSync(folder, { recursive: true });
  const at = (name) => path.join(folder, name);
  const openssl = (...args) => execFileSync("openssl", args, { stdio: "pipe" });
  writeFileSync(at("authority.cnf"), "[req]\ndistinguished_name=n\nx509_extensions=e\nprompt=no\n[n]\nCN=NeuralGTR rehearsal\n[e]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\n");
  writeFileSync(at("names.cnf"), `basicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=${HOSTS.map((h) => `DNS:${h}`).join(",")}\n`);
  writeFileSync(at("request.cnf"), "[req]\ndistinguished_name=n\nprompt=no\n[n]\nCN=github.com\n");
  const key = (name) => ["-newkey", "rsa:2048", "-nodes", "-keyout", at(name)];
  openssl("req", "-x509", ...key("authority.key"), "-out", at("authority.crt"), "-days", "2", "-config", at("authority.cnf"));
  openssl("req", ...key("server.key"), "-out", at("server.csr"), "-config", at("request.cnf"));
  openssl("x509", "-req", "-in", at("server.csr"), "-CA", at("authority.crt"), "-CAkey", at("authority.key"), "-CAcreateserial", "-days", "2", "-extfile", at("names.cnf"), "-out", at("server.crt"));
}

/** `own`: packages of that very version, which are taken first. The others come from an earlier run, and what it didn't make is a made-up file. */
function collect(packages, own, to, version) {
  const files = (folder) => readdirSync(folder, { recursive: true }).map((f) => path.join(folder, f));
  const [ours, theirs] = [files(own), files(packages)];
  mkdirSync(to, { recursive: true });
  for (const [system, endings] of Object.entries(PACKAGES)) {
    for (const end of ["aarch64", "x86_64"].flatMap((cpu) => endings.map((e) => `-${system}-${cpu}.${e}`))) {
      const name = `NeuralGTR-${version}${end}`;
      const found = ours.find((f) => path.basename(f) === name) ?? theirs.find((f) => f.endsWith(end));
      if (found) copyFileSync(found, path.join(to, name));
      else writeFileSync(path.join(to, name), `Made up, as no run made ${name}.\n`);
      console.log(`${name}: ${found ? (ours.includes(found) ? "built here" : "an earlier run's") : "MADE UP"}`);
    }
  }
}

/** The release as GitHub's list has it. */
const asGitHub = (folder, version, state, published) => ({
  tag_name: `v${version}`,
  name: `NeuralGTR ${version}`,
  body: "A rehearsal.",
  html_url: `https://github.com${REPOSITORY}/releases/tag/v${version}`,
  draft: state === "draft",
  prerelease: state === "prerelease",
  published_at: state === "draft" ? null : published,
  assets: readdirSync(folder).map((name) => ({ name, state: "uploaded", download_count: 0, browser_download_url: `https://github.com${REPOSITORY}/releases/download/v${version}/${name}` })),
});

function serve(folder, certificates, version, list, stateFile) {
  const real = JSON.parse(readFileSync(list, "utf8"));
  const published = `${new Date().toISOString().slice(0, 19)}Z`;
  const files = `${REPOSITORY}/releases/download/v${version}/`;
  const options = { key: readFileSync(path.join(certificates, "server.key")), cert: readFileSync(path.join(certificates, "server.crt")) };
  const server = https.createServer(options, (req, res) => {
    const { pathname } = new URL(req.url, "https://github.com");
    const none = () => res.writeHead(404).end("Not found");
    if (req.headers.host === "api.github.com") {
      if (pathname !== `/repos${REPOSITORY}/releases`) return void none();
      const state = readFileSync(stateFile, "utf8").trim();
      return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([asGitHub(folder, version, state, published), ...real]));
    }
    if (req.headers.host === "github.com") {
      const file = path.join(folder, path.basename(decodeURIComponent(pathname)));
      if (!pathname.startsWith(files) || !existsSync(file)) return void none();
      console.log(`GitHub gives ${path.basename(file)}`);
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(file).size });
      return void (req.method === "HEAD" ? res.end() : createReadStream(file).pipe(res));
    }
    const on = http.request({ host: "127.0.0.1", port: 3000, method: req.method, path: req.url, headers: { ...req.headers, "x-forwarded-proto": "https" } }, (from) => {
      res.writeHead(from.statusCode, from.headers);
      from.pipe(res);
    });
    on.on("error", () => res.writeHead(502).end("The website doesn't answer."));
    req.pipe(on);
  });
  server.listen(443, "127.0.0.1", () => console.log(`Standing in for ${HOSTS.join(", ")}`));
}

const [what, ...args] = process.argv.slice(2);
if (what === "certificate" && args.length === 1) certificate(...args);
else if (what === "collect" && args.length === 4) collect(...args);
else if (what === "serve" && args.length === 5) serve(...args);
else throw new Error("Say certificate <folder>, collect <packages> <own> <to> <version>, or serve <release> <certificate> <version> <releases.json> <state>.");
