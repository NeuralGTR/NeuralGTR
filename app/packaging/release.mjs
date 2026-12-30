// The signed answer the app's update check reads (crates/ngtr-update/src/release.rs):
//   node app/packaging/release.mjs <folder of packages> <address they are served at> <days of rollout> [before] > latest.json
// With "before" it is in the words that 0.7.0 knows, which called itself neuralgtr-native.
// NGTR_UPDATE_SIGNING_KEY is the private key, an Ed25519 one as PEM. `node app/packaging/release.mjs key` makes a pair: the
// private one goes to the file named after it, the public one (NGTR_UPDATE_KEYS) is printed.
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [dir, address, days = "7", words] = process.argv.slice(2);
const product = words === "before" ? "neuralgtr-native" : "neuralgtr";
if (dir === "key") {
  if (!address) throw new Error("Say which file the private key goes to.");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(address, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  // The last 32 bytes are the key itself.
  console.log(publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64"));
} else {
  const key = createPrivateKey(process.env.NGTR_UPDATE_SIGNING_KEY ?? "");
  if (key.asymmetricKeyType !== "ed25519") throw new Error("NGTR_UPDATE_SIGNING_KEY must be an Ed25519 key.");
  // What each system replaces itself with: the zip, the installer, the AppImage.
  const NAME = /^NeuralGTR-(.+)-(macos-(?:aarch64|x86_64)(?=\.zip$)|windows-(?:aarch64|x86_64)(?=\.exe$)|linux-(?:aarch64|x86_64)(?=\.AppImage$))/;
  const found = readdirSync(dir).flatMap((name) => {
    const m = NAME.exec(name);
    return m ? [{ name, version: m[1], system: m[2] }] : [];
  });
  const versions = new Set(found.map((f) => f.version));
  if (versions.size !== 1) throw new Error(`The packages must be of one version; found ${[...versions].join(", ") || "none"}.`);
  const files = Object.fromEntries(
    found.map(({ name, system }) => {
      const bytes = readFileSync(path.join(dir, name));
      return [system, { url: `${address.replace(/\/+$/, "")}/${name}`, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }];
    }),
  );
  const release = {
    product,
    version: [...versions][0],
    published: Math.floor(Date.now() / 1000),
    rolloutDays: Number(days),
    page: "https://github.com/NeuralGTR/NeuralGTR/releases",
    files,
  };
  const signed = Buffer.from(JSON.stringify(release));
  const signature = sign(null, Buffer.concat([Buffer.from(`${product}-update-v1\n`), signed]), key);
  console.log(JSON.stringify({ signed: signed.toString("base64"), signatures: [signature.toString("base64")] }));
}
