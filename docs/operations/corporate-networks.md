# Corporate networks

Behind a company proxy, an antivirus or a firewall that inspects HTTPS, or a gateway that asks for a client
certificate, NeuralGTR Desktop, its agent host and `ngtr` need to know about it. This page covers the settings
file, the variables, what each part of the app honors and the security rules behind them.

## Contents

- [The settings](#the-settings)
- [What each part honors](#what-each-part-honors)
- [Proxies](#proxies)
- [Extra certificate authorities](#extra-certificate-authorities)
- [Client certificates](#client-certificates)
- [Security](#security)
- [Checking it works](#checking-it-works)

## The settings

One file, `~/.neuralgtr/network.json`, read by the desktop app and by `ngtr`. Every key is optional; a missing
file means the system's settings.

```json
{
  "proxy": "http://proxy.corp.example:3128",
  "noProxy": [".corp.example", "10.0.0.0/8"],
  "caFiles": ["/etc/corp/inspection-ca.pem"],
  "systemCa": true,
  "clientCert": { "pfx": "/Users/me/certs/laptop.p12", "passphrase": "…" }
}
```

| Key | Variable | Meaning |
| --- | --- | --- |
| `proxy` | `NEURALGTR_PROXY` | `"system"` (default), `"none"` (direct) or an `http://` / `https://` proxy URL, credentials allowed (`http://user:pass@host:port`). A bare `host:port` means `http://`. |
| `noProxy` | `NEURALGTR_NO_PROXY` | Hosts that skip the proxy (comma-separated in the variable). Loopback always skips it. |
| `caFiles` | `NEURALGTR_CA_CERTS` | PEM files with extra certificate authorities to trust (separated by `:`, `;` on Windows). |
| `systemCa` | `NEURALGTR_SYSTEM_CA` | Also trust the operating system's certificate store (default on; `0` turns it off). |
| `clientCert.pfx` | `NEURALGTR_CLIENT_PFX` | A PKCS#12 client certificate (`.p12` / `.pfx`). |
| `clientCert.cert` + `.key` | `NEURALGTR_CLIENT_CERT`, `NEURALGTR_CLIENT_KEY` | Or a PEM certificate and its key. Not both forms. |
| `clientCert.passphrase` | `NEURALGTR_CLIENT_CERT_PASSPHRASE` | The key's passphrase. |

A variable wins over the file. In the desktop app the variables can also go in the app's `neuralgtr.env`
([desktop.md](../product/desktop.md)). A file that can't be read, a SOCKS proxy, a certificate without its key or a
wrong passphrase is refused as a whole, with a message saying which; nothing is half applied. The desktop app shows
the message and goes on with the system's settings, so a typo can't lock you out; `ngtr` stops with it.

## What each part honors

| Part | Proxy | Extra CAs and the system store | Client certificate |
| --- | --- | --- | --- |
| Desktop main process (remote MCP servers and their sign-ins, model downloads) | yes | yes | yes |
| The app's window, sign-in, updates (Chromium) | yes (a proxy URL is set on the app's session; `"system"` keeps the OS's settings and PAC files) | the OS store only | only from the OS keychain (Chromium asks for it) |
| Bundled web server (model providers, web search, `fetch_url`) | yes | yes | yes |
| Agent host (Code sessions, automations) | yes | yes | yes |
| `ngtr` | yes | yes | yes |
| A hosted web server (Modal) | only when a `NEURALGTR_*` variable above is set | same | same |

The desktop app reads the settings once at start, applies them to its own requests and hands them to the bundled
server and the agent host as the `NEURALGTR_*` variables (`desktop/src/network.ts`, `networkChildEnv`); both apply
them before anything goes out (`web/src/instrumentation.ts`, `web/src/lib/agent/node/host-main.ts`, with
`web/src/lib/network/corporate.ts`). Change the file, then restart the app.

Whatever the settings, `fetch` in the desktop app and in `ngtr` speaks HTTP/1.1, also where a server offers HTTP/2: over HTTP/2 Node's
`fetch` took a large file at 1 MB/s on a line that gives 25 (a model from Hugging Face, 2026-12-30).

## Proxies

- **`"system"`.** Node doesn't read the operating system's proxy settings, so the desktop app asks Chromium which
  proxy it would use for the internet (its settings or a PAC file) and passes that on. A PAC file that picks
  different proxies for different hosts is followed only by the window; the rest uses the internet one. Set
  `proxy` explicitly in that case. Without the app (`ngtr`), `"system"` means `HTTPS_PROXY`, `HTTP_PROXY` and
  `NO_PROXY`.
- **A proxy URL** is used for HTTP and HTTPS (HTTPS through `CONNECT`). Its user name and password answer the
  proxy's sign-in, also in the window.
- **Only HTTP proxies.** SOCKS is refused rather than silently ignored, since ignoring it would send traffic
  around the proxy.
- Commands the agent runs in a project (and the terminal) get the proxy the usual way, from `HTTPS_PROXY` and
  friends in their environment; set those for tools such as `git` and `npm`.

## Extra certificate authorities

An antivirus or a firewall that inspects HTTPS signs every site with its own authority. NeuralGTR trusts Node's
bundled authorities, the operating system's store (`systemCa`, on by default, which picks up an authority your
IT department installed) and any `caFiles`. If you still see `unable to get local issuer certificate` or
`self-signed certificate in certificate chain`, export the inspection authority as PEM and add it to `caFiles`.

## Client certificates

A gateway that asks for a client certificate (mutual TLS) gets the configured one on every connection from the
desktop main process, the bundled server, the agent host and `ngtr`. The window uses the operating system's
keychain instead: install the certificate there too if a page in the window needs it.

## Security

- The passphrase and the proxy's password are secrets: [`describeNetwork`](../../web/src/lib/network/corporate.ts)
  never prints them, and `ngtr debug` and bug reports show only whether one is set.
- Settings come only from your own file and environment. A project can't set them (they are never read from a
  project's `.neuralgtr/` folder), and a page or the model can't change them.
- The SSRF guard is unchanged: a page the model fetches must still resolve to public addresses, checked before
  the request ([security.md](security.md)). An intranet name that resolves to a private address is refused even
  though the proxy could reach it.
- Loopback never goes through the proxy, so the app's own server and local model servers stay on the machine.
- Turning `systemCa` off trusts fewer authorities; nothing here can turn certificate checking off.

## Checking it works

```bash
ngtr debug config
```

shows the network settings in force without secrets (see [Troubleshooting](troubleshooting.md)). For a
client certificate, `curl --cert` against the same gateway tells a bad certificate apart from a bad setting.
