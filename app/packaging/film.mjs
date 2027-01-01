// Whether the browser engine of an installed package plays an MP4 video, with its picture and its sound: the system has to decode it
// (docs/product/desktop-core.md#mp4-videos-on-linux), so a package that can't reach its decoders shows here.
//   node app/packaging/film.mjs <the engine's program>     where the app starts it, or in the Snap's own shell
//   node app/packaging/film.mjs                            in the Flatpak, which starts the one in /opt as the app does
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { fromFlatpak, start, startProxy, stopAll, until } from "../browser/test/engine.mjs";

const film = readFileSync(new URL("../browser/test/green.mp4", import.meta.url));
const proxy = await startProxy((url, s) =>
  url.pathname === "/green.mp4"
    ? s.writeHead(200, { "content-type": "video/mp4", "content-length": film.length }).end(film)
    : s.writeHead(200, { "content-type": "text/html" }).end("<video id=v src=/green.mp4 loop muted></video>"),
);
const at = process.argv[2];
if (!at && !existsSync("/.flatpak-info")) throw new Error("Say which engine.");
const engine = start(proxy, at ? { at: path.resolve(at) } : fromFlatpak());
try {
  const page = await engine.open("http://site.test/");
  await until("the video, or its error", () => engine.js(page, "v.readyState >= 2 || v.error !== null"), 20_000);
  const error = await engine.js(page, "v.error && `${v.error.code} ${v.error.message}`");
  if (error) throw new Error(`The video can't be played: ${error}`);
  await engine.js(page, "v.play().then(() => 1)");
  await until("the video going on", () => engine.js(page, "v.currentTime > 0.5"), 20_000);
  // What the page itself sees of it.
  const [red, green, blue] = await until("its picture", () =>
    engine.js(page, `(() => { const c = new OffscreenCanvas(8, 8).getContext("2d"); c.drawImage(v, 0, 0, 8, 8); const d = [...c.getImageData(4, 4, 1, 1).data]; return d[3] === 255 && d; })()`),
  );
  if (green < 100 || red > green / 2 || blue > green / 2) throw new Error(`Its picture isn't green: ${red}, ${green}, ${blue}`);
  await until("its sound", () => engine.js(page, "v.webkitAudioDecodedByteCount > 0"));
  console.log("An MP4 video plays, with its picture and its sound.");
} finally {
  await stopAll();
}
