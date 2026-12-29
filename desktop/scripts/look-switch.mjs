import { app } from "electron";
app.commandLine.appendSwitch("auth-server-allowlist", "nobody.invalid");
console.log("switch at", app.isReady());
