/**
 * Connectors (docs/product/connectors.md): apps the model can use in chats and Code, each a remote MCP server its
 * maker runs. Connecting one adds it to your MCP servers (docs/product/desktop.md#mcp-servers), so it signs in, runs
 * and asks before changes exactly like a server you typed in yourself. Shared by the desktop app's Settings →
 * Connectors and `ngtr mcp add <id>`.
 *
 * Every address here is the maker's own, checked to answer MCP's `initialize` (or ask for a sign-in) on 2026-12-14.
 * `auth` says how it signs in:
 * - `oauth`: the server's own sign-in page in the browser (it registers apps itself, RFC 7591, which our client needs).
 * - `token`: a token you make on the maker's site, sent as a header; their sign-in only takes apps they approved.
 * - `none`: public, nothing to sign in to.
 * Servers that only take approved apps and have no token (Slack, Figma, Asana, Box, HubSpot today) aren't listed:
 * connecting them would fail. Add them as a custom connector once they open up.
 */

export type ConnectorAuth = "oauth" | "token" | "none";
export type ConnectorCategory = "work" | "code" | "docs" | "business" | "files" | "search";

export interface Connector {
  /** Also its MCP server name, so its tools are `mcp__<id>__<tool>`. */
  id: string;
  name: string;
  url: string;
  auth: ConnectorAuth;
  category: ConnectorCategory;
  /** `token` connectors: the header it goes in, how its value is written (`{token}` is replaced), where to make one. */
  token?: { header: string; format: string; url: string };
}

const bearer = (url: string) => ({ header: "Authorization", format: "Bearer {token}", url });

export const CONNECTORS: readonly Connector[] = [
  // Work and projects
  { id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", auth: "oauth", category: "work" },
  { id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", auth: "oauth", category: "work" },
  { id: "atlassian", name: "Atlassian (Jira, Confluence)", url: "https://mcp.atlassian.com/v1/mcp", auth: "oauth", category: "work" },
  { id: "monday", name: "monday.com", url: "https://mcp.monday.com/mcp", auth: "oauth", category: "work" },
  { id: "clickup", name: "ClickUp", url: "https://mcp.clickup.com/mcp", auth: "oauth", category: "work" },
  { id: "todoist", name: "Todoist", url: "https://ai.todoist.net/mcp", auth: "oauth", category: "work" },
  { id: "airtable", name: "Airtable", url: "https://mcp.airtable.com/mcp", auth: "oauth", category: "work" },
  { id: "miro", name: "Miro", url: "https://mcp.miro.com/", auth: "oauth", category: "work" },
  { id: "intercom", name: "Intercom", url: "https://mcp.intercom.com/mcp", auth: "oauth", category: "work" },
  { id: "close", name: "Close", url: "https://mcp.close.com/mcp", auth: "oauth", category: "work" },
  // Code and infrastructure
  { id: "github", name: "GitHub", url: "https://api.githubcopilot.com/mcp/", auth: "token", category: "code", token: bearer("https://github.com/settings/personal-access-tokens") },
  { id: "gitlab", name: "GitLab", url: "https://gitlab.com/api/v4/mcp", auth: "oauth", category: "code" },
  { id: "sentry", name: "Sentry", url: "https://mcp.sentry.dev/mcp", auth: "oauth", category: "code" },
  { id: "vercel", name: "Vercel", url: "https://mcp.vercel.com", auth: "oauth", category: "code" },
  { id: "netlify", name: "Netlify", url: "https://netlify-mcp.netlify.app/mcp", auth: "oauth", category: "code" },
  { id: "supabase", name: "Supabase", url: "https://mcp.supabase.com/mcp", auth: "oauth", category: "code" },
  { id: "neon", name: "Neon", url: "https://mcp.neon.tech/mcp", auth: "oauth", category: "code" },
  { id: "prisma", name: "Prisma Postgres", url: "https://mcp.prisma.io/mcp", auth: "oauth", category: "code" },
  { id: "railway", name: "Railway", url: "https://mcp.railway.com", auth: "oauth", category: "code" },
  { id: "render", name: "Render", url: "https://mcp.render.com/mcp", auth: "token", category: "code", token: bearer("https://dashboard.render.com/u/settings#api-keys") },
  { id: "posthog", name: "PostHog", url: "https://mcp.posthog.com/mcp", auth: "oauth", category: "code" },
  { id: "semgrep", name: "Semgrep", url: "https://mcp.semgrep.ai/mcp", auth: "oauth", category: "code" },
  { id: "jam", name: "Jam", url: "https://mcp.jam.dev/mcp", auth: "oauth", category: "code" },
  // Docs and knowledge (public)
  { id: "context7", name: "Context7 (library docs)", url: "https://mcp.context7.com/mcp", auth: "none", category: "docs" },
  { id: "deepwiki", name: "DeepWiki (GitHub repos explained)", url: "https://mcp.deepwiki.com/mcp", auth: "none", category: "docs" },
  { id: "microsoft-learn", name: "Microsoft Learn", url: "https://learn.microsoft.com/api/mcp", auth: "none", category: "docs" },
  { id: "aws-knowledge", name: "AWS Knowledge", url: "https://knowledge-mcp.global.api.aws", auth: "none", category: "docs" },
  { id: "cloudflare-docs", name: "Cloudflare Docs", url: "https://docs.mcp.cloudflare.com/mcp", auth: "none", category: "docs" },
  { id: "huggingface", name: "Hugging Face", url: "https://huggingface.co/mcp", auth: "none", category: "docs" },
  // Business and payments
  { id: "stripe", name: "Stripe", url: "https://mcp.stripe.com", auth: "oauth", category: "business" },
  { id: "paypal", name: "PayPal", url: "https://mcp.paypal.com/mcp", auth: "oauth", category: "business" },
  { id: "square", name: "Square", url: "https://mcp.squareup.com/mcp", auth: "oauth", category: "business" },
  { id: "wix", name: "Wix", url: "https://mcp.wix.com/mcp", auth: "oauth", category: "business" },
  { id: "webflow", name: "Webflow", url: "https://mcp.webflow.com/mcp", auth: "oauth", category: "business" },
  { id: "amplitude", name: "Amplitude", url: "https://mcp.amplitude.com/mcp", auth: "oauth", category: "business" },
  // Files and design
  { id: "dropbox", name: "Dropbox", url: "https://mcp.dropbox.com/mcp", auth: "oauth", category: "files" },
  { id: "canva", name: "Canva", url: "https://mcp.canva.com/mcp", auth: "oauth", category: "files" },
  // Search and the web
  { id: "exa", name: "Exa", url: "https://mcp.exa.ai/mcp", auth: "none", category: "search" },
  { id: "tavily", name: "Tavily", url: "https://mcp.tavily.com/mcp", auth: "oauth", category: "search" },
  { id: "apify", name: "Apify", url: "https://mcp.apify.com", auth: "oauth", category: "search" },
  { id: "kiwi", name: "Kiwi.com flights", url: "https://mcp.kiwi.com", auth: "none", category: "search" },
];

export const CONNECTOR_CATEGORIES: readonly ConnectorCategory[] = ["work", "code", "docs", "business", "files", "search"];

export const connectorById = (id: string): Connector | undefined => CONNECTORS.find((c) => c.id === id);

/** Two addresses of one server: the same origin and path, a trailing slash aside. */
export const sameUrl = (a: string, b: string) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname.replace(/\/+$/, "") === y.pathname.replace(/\/+$/, "");
  } catch {
    return false;
  }
};

/** The connector a saved server is, by its address (a server added by hand under another name counts too). */
export const connectorFor = (url: string | undefined): Connector | undefined => (url ? CONNECTORS.find((c) => sameUrl(c.url, url)) : undefined);

/** Filters the directory by words in the name or id and by category. */
export function findConnectors(query: string, category: ConnectorCategory | "all" = "all"): Connector[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return CONNECTORS.filter((c) => (category === "all" || c.category === category) && words.every((w) => c.name.toLowerCase().includes(w) || c.id.includes(w)));
}

/** The header a `token` connector sends, from the token the user pasted; empty when there is no token. */
export function tokenHeader(c: Connector, token: string): Record<string, string> {
  const t = token.trim();
  if (!c.token || !t) return {};
  return { [c.token.header]: c.token.format.replace("{token}", t) };
}
