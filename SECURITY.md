# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for a security problem. Report it privately through GitHub:
on the repository page, open **Security → Report a vulnerability**. Only the maintainers can see
the report.

Please include:

- what is affected (the web app, an API route, the desktop app, the model server, a deploy script)
- steps to reproduce it, or a proof of concept
- what an attacker could do with it

We'll confirm we got the report, keep you updated while we fix it, and credit you when the fix is
released, unless you'd rather not be named.

## Scope

In scope: the code in this repository and the deployments built from it. Out of scope: problems
in third-party services or providers a user connects (report those to the provider), and
findings that need a compromised device or browser.

## How NeuralGTR is protected

The threat model, security headers, network isolation, the SSRF guard, audit results and known
gaps are documented in [docs/operations/security.md](docs/operations/security.md).
