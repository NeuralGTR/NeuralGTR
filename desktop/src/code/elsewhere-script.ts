/**
 * The few lines NeuralGTR runs on another computer before anything of ours is there
 * (docs/product/remote.md#projects-over-ssh-and-in-wsl): find Node.js, say what is there, and, only when told to, write
 * one file and check its SHA-256; then start it. What it says before that starts with `@ngtr `, so a greeting printed
 * by the other computer's shell isn't taken for an answer.
 *
 * The script travels as base64 inside a command without quotes, `$` or backslashes, so every login shell (bash, zsh,
 * fish, csh) and `wsl.exe` pass it on unchanged. The connection's own input is kept as descriptor 3 for Node.
 */

export const MARK = "@ngtr ";
/** The folder in the other computer's home, one per build. */
export const INSTALL_DIR = ".neuralgtr/remote";
export const MIN_NODE = 22;

export interface Build {
  version: string;
  /** Of the file as it is written there. */
  sha256: string;
}

export const buildKey = (b: Build) => `${b.version}-${b.sha256.slice(0, 12)}`;

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

const findNode = `
n=$(command -v node 2>/dev/null)
if [ ! -x "$n" ] && [ -n "$SHELL" ]; then n=$("$SHELL" -lc 'command -v node' 2>/dev/null </dev/null | tail -n 1); fi
if [ ! -x "$n" ]; then
  for c in /usr/local/bin/node /opt/homebrew/bin/node "$HOME"/.nvm/versions/node/*/bin/node "$HOME/.volta/bin/node" "$HOME/.local/share/mise/shims/node" "$HOME/.asdf/shims/node"; do
    if [ -x "$c" ]; then n=$c; fi
  done
fi
if [ ! -x "$n" ]; then echo '${MARK}{"t":"no-node"}'; exit 3; fi
# The PATH of the user's own shell, which a connection without a terminal often doesn't get: the agent's commands need it.
p=$("$SHELL" -lc 'printf "%s\\n" "$PATH"' 2>/dev/null </dev/null | tail -n 1)
case "$p" in /*:*) PATH=$p ;; esac
PATH="$(dirname "$n"):$PATH"
export PATH
`;

/** Runs `script` (POSIX sh, with the connection's input on descriptor 3) through any login shell. */
const wrap = (script: string) => `exec 3<&0;echo ${b64(script)}|base64 -d|sh`;

/** A small command beside it, so a person can run the same `ngtr` there by a name they can read (`ssh -t host .neuralgtr/remote/ngtr`). */
export const LAUNCHER = `${INSTALL_DIR}/ngtr`;

/** Written for old versions of Node too, so an old one can say that it is old. */
const looker = (b: Build) => `
var fs=require("fs"),path=require("path"),os=require("os"),zlib=require("zlib"),crypto=require("crypto");
var dir=path.join(os.homedir(),${JSON.stringify(INSTALL_DIR)},${JSON.stringify(buildKey(b))}),file=path.join(dir,"ngtr.cjs"),sha=${JSON.stringify(b.sha256)};
function say(o){process.stdout.write(${JSON.stringify(MARK)}+JSON.stringify(o)+"\\n")}
function sum(d){return crypto.createHash("sha256").update(d).digest("hex")}
function q(s){return "'"+s.replace(/'/g,"'\\\\''")+"'"}
function there(){
  try{if(sum(fs.readFileSync(file))!==sha)return false}catch(e){return false}
  try{var l=path.join(os.homedir(),${JSON.stringify(LAUNCHER)}),t=l+"."+process.pid;fs.writeFileSync(t,"#!/bin/sh\\nexec "+q(process.execPath)+" "+q(file)+' "$@"\\n',{mode:448});fs.renameSync(t,l)}catch(e){}
  return true;
}
if(parseInt(process.versions.node,10)<${MIN_NODE}){say({t:"old-node",node:process.versions.node});process.exit(3)}
if(process.platform!=="darwin"&&process.platform!=="linux"){say({t:"unsupported"});process.exit(3)}
say({t:"found",platform:process.platform,arch:process.arch,node:process.versions.node,dir:dir,installed:there()});
var parts=[],have=0,want=0;
function onData(d){parts.push(d);have+=d.length;next()}
function take(n){var all=Buffer.concat(parts),r=all.subarray(0,n);parts=[all.subarray(n)];have=all.length-n;return r}
function next(){
  if(want){
    if(have<want)return;
    var gz=take(want);want=0;
    try{
      var data=zlib.gunzipSync(gz,{maxOutputLength:268435456});
      if(sum(data)!==sha)throw new Error("The file didn't arrive as it was sent.");
      fs.mkdirSync(dir,{recursive:true,mode:448});fs.chmodSync(dir,448);
      var tmp=file+"."+process.pid;fs.writeFileSync(tmp,data,{mode:384});fs.renameSync(tmp,file);
      if(!there())throw new Error("The file couldn't be read back.");
      say({t:"installed"});
    }catch(e){say({t:"failed",error:String(e&&e.message||e).slice(0,300)});process.exit(4)}
  }
  var all=Buffer.concat(parts),i=all.indexOf(10);
  if(i<0){if(all.length>4096)process.exit(4);return}
  var line=take(i+1).toString("utf8").trim(),m=/^install (\\d{1,9})$/.exec(line);
  if(m){want=Number(m[1]);return next()}
  if(line==="run"&&there()){
    process.stdin.removeListener("data",onData);process.stdin.pause();
    process.argv=[process.argv[0],file,"elsewhere-bridge"];
    require(file);return;
  }
  process.exit(4);
}
process.stdin.on("data",onData);process.stdin.on("end",function(){if(process.argv[2]!=="elsewhere-bridge")process.exit(0)});
`;

/** Looks, installs when told to, then becomes the bridge to the agent there (cli/elsewhere-host.ts). */
export const bridgeScript = (b: Build): string => wrap(`${findNode}exec "$n" -e "$(echo ${b64(looker(b))}|base64 -d)" <&3 3<&-\n`);
