import { cleanOptions, type ModelOptions } from "@/lib/models/model-options";
import { ConnectionError, MAX_CONNECTIONS, normalizeConnection, type ProviderConnection, type ProviderHeaders } from "@/lib/models/providers";
import { translator } from "@/lib/i18n/core";

/**
 * The whole model setup as one JSON file:
 * providers, the helper model and every model's options. Export it to move to another browser
 * or share a setup; keys are left out unless asked for. Import adds what it finds.
 */

export const CONFIG_FORMAT = "neuralgtr.config/1";

export interface ConfigProvider extends ProviderConnection {
  key?: string;
  headers?: ProviderHeaders;
}

export interface WorkspaceConfig {
  format: typeof CONFIG_FORMAT;
  providers: ConfigProvider[];
  helperModel: string;
  models: Record<string, ModelOptions>;
}

export function exportConfig(
  providers: (ProviderConnection & { key?: string; headers?: ProviderHeaders })[],
  settings: { helperModel: string; modelOptions: Record<string, ModelOptions> },
  includeKeys: boolean,
): string {
  const config: WorkspaceConfig = {
    format: CONFIG_FORMAT,
    providers: providers.map((p) => ({
      id: p.id,
      kind: p.kind,
      label: p.label,
      baseUrl: p.baseUrl,
      models: p.models,
      ...(includeKeys && p.key ? { key: p.key } : {}),
      ...(includeKeys && p.headers && Object.keys(p.headers).length ? { headers: p.headers } : {}),
    })),
    helperModel: settings.helperModel,
    models: settings.modelOptions,
  };
  return JSON.stringify(config, null, 2);
}

export interface ParsedConfig {
  providers: (ProviderConnection & { key: string; headers: ProviderHeaders })[];
  helperModel?: string;
  modelOptions: Record<string, ModelOptions>;
  /** Providers that couldn't be read, with why. */
  skipped: string[];
}

/** Reads a config file; throws an Error with a message for people when it isn't one. */
export function parseConfig(text: string): ParsedConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(translator("settings")("models.setupNotJson"));
  }
  const o = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
  if (!o || o.format !== CONFIG_FORMAT) throw new Error(translator("settings")("models.notSetupFile"));
  const providers: ParsedConfig["providers"] = [];
  const skipped: string[] = [];
  for (const p of (Array.isArray(o.providers) ? o.providers : []).slice(0, MAX_CONNECTIONS)) {
    try {
      providers.push(normalizeConnection(p, { requireKey: false }));
    } catch (e) {
      const label = (p as { label?: unknown })?.label;
      skipped.push(`${typeof label === "string" ? label : "A provider"}: ${e instanceof ConnectionError ? e.message : "not valid"}`);
    }
  }
  return {
    providers,
    helperModel: typeof o.helperModel === "string" ? o.helperModel : undefined,
    modelOptions: cleanOptions(o.models),
    skipped,
  };
}
