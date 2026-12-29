import { BrowserWindow, app, session } from "electron";
const proxy = process.argv.slice(1).filter((a) => !a.startsWith("--"))[1];
setTimeout(() => app.exit(1), 60_000);
app.whenReady().then(async () => {
  const ses = session.fromPartition("x");
  await ses.setProxy({ mode: "fixed_servers", proxyRules: proxy, proxyBypassRules: "" });
  await ses.resolveHost("www.example.com").then((r) => console.log("resolved", JSON.stringify(r)), (e) => console.log(String(e)));
  const w = new BrowserWindow({ show: false, webPreferences: { session: ses } });
  w.webContents.setWebRTCIPHandlingPolicy("default_public_interface_only");
  await w.loadURL("http://www.site.example/page");
  await w.webContents.executeJavaScript(`(async () => {
    document.head.append(Object.assign(document.createElement("link"), { rel: "dns-prefetch", href: "//www.example.org" }));
    const c = new RTCPeerConnection({ iceServers: [{ urls: ["turn:www.example.net?transport=tcp", "stun:www.example.net"], username: "a", credential: "b" }] });
    c.createDataChannel("x"); await c.setLocalDescription();
  })()`);
  await new Promise((r) => setTimeout(r, 6000));
  app.exit(0);
});
