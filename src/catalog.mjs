/**
 * What T3 Code offers for Freebuff before a session has been started.
 *
 * The CLI is only started when a prompt is sent, so the picker needs a catalog
 * that does not depend on it. Rows mirror Freebuff's own picker: free models
 * first, then paid ones. A selection is applied to the CLI when the first
 * prompt is sent, by its own `/model` picker; a label that the CLI does not
 * offer is reported, never silently ignored.
 */

export const FREEBUFF_MODES = [
  {
    id: "efficient",
    name: "Efficient",
    description: "Fastest replies, least reasoning. Spends the fewest hours.",
  },
  {
    id: "balanced",
    name: "Balanced",
    description: "Default reasoning for everyday work.",
  },
  {
    id: "powerful",
    name: "Powerful",
    description: "Most reasoning for hard problems. Spends hours fastest.",
  },
];

/** `picker` is the label the CLI draws; `modelId` is what T3 stores. */
export const FREEBUFF_MODELS = [
  // Always free, unlimited (use no hours).
  {
    modelId: "beam-1.0",
    name: "Beam 1.0",
    picker: "Beam 1.0",
    description: "Free \\u00b7 experimental model, uses no hours.",
  },
  {
    modelId: "glyph-cluster",
    name: "Glyph Cluster",
    picker: "Glyph Cluster",
    description: "Free \\u00b7 experimental model, uses no hours.",
  },
  {
    modelId: "nemotron-3.5-lightning",
    name: "Nemotron 3.5 Lightning",
    picker: "Nemotron 3.5 Lightning",
    description: "Free \\u00b7 experimental model, uses no hours.",
  },
  // Free, unmetered.
  {
    modelId: "solar-pro-4",
    name: "Solar Pro 4",
    picker: "Solar Pro 4",
    description: "Free \\u00b7 Upstage's larger model, unmetered.",
  },
  {
    modelId: "solar-mini-4.5",
    name: "Solar Mini 4.5",
    picker: "Solar Mini 4.5",
    description: "Free \\u00b7 Upstage's fast compact model, unmetered.",
  },
  // Free, spend hours.
  {
    modelId: "deepseek-v4.1-flash-efficient",
    name: "DeepSeek V4.1 Flash Efficient",
    picker: "DeepSeek V4.1 Flash Efficient",
    description: "Free \\u00b7 same model in efficient mode (fewest hours).",
  },
  {
    modelId: "deepseek-v4.1-flash-slow",
    name: "DeepSeek V4.1 Flash Slow",
    picker: "DeepSeek V4.1 Flash Slow",
    description: "Free \\u00b7 same model streamed slower, fewest hours.",
  },
  {
    modelId: "deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    picker: "DeepSeek V4.1 Flash",
    description: "Free \\u00b7 balanced free-tier model (2x hours).",
  },
  {
    modelId: "deepseek-v4.1-flash-fast",
    name: "DeepSeek V4.1 Flash Fast",
    picker: "DeepSeek V4.1 Flash Fast",
    description: "Free \\u00b7 fastest free-tier model (3x hours).",
  },
  {
    modelId: "glm-5.3-flash",
    name: "GLM 5.3 Flash",
    picker: "GLM 5.3 Flash",
    description: "Free tier \\u00b7 fast.",
  },
  // Paid plans.
  {
    modelId: "gpt-6-luna",
    name: "GPT-6 Luna",
    picker: "GPT-6 Luna",
    description: "Paid plans \\u00b7 strong all-around with images.",
  },
  {
    modelId: "muse-spark-1.3",
    name: "Muse Spark 1.3",
    picker: "Muse Spark 1.3",
    description: "Paid plans \\u00b7 falls back when busy.",
  },
  {
    modelId: "muse-ember",
    name: "Muse Ember",
    picker: "Muse Ember",
    description: "Paid plans \\u00b7 fast coding model.",
  },
  {
    modelId: "claude-haiku-5.5-100k",
    name: "Claude Haiku 5.5 \\u00b7 100k context",
    picker: "Claude Haiku 5.5 \\u00b7 100k context",
    description: "Paid plans \\u00b7 Anthropic fast model.",
  },
  {
    modelId: "gpt-6.1-terra",
    name: "GPT-6.1 Terra",
    picker: "GPT-6.1 Terra",
    description: "Paid plans \\u00b7 two sessions a day.",
  },
];

export const DEFAULT_MODEL_ID = "deepseek-v4.1-flash";

export const DEFAULT_MODE_ID = "balanced";

/** ACP's session state shapes, built from the catalog above. */
export function modelState(currentModelId = DEFAULT_MODEL_ID, models = FREEBUFF_MODELS) {
  const list = Array.isArray(models) && models.length > 0 ? models : FREEBUFF_MODELS;
  const known = list.some((model) => model.modelId === currentModelId);
  return {
    availableModels: list.map((model) => ({
      modelId: model.modelId,
      name: model.name,
      description: model.description,
    })),
    currentModelId: known ? currentModelId : list[0].modelId,
  };
}

export function modeState(currentModeId = DEFAULT_MODE_ID) {
  const known = FREEBUFF_MODES.some((mode) => mode.id === currentModeId);
  return {
    availableModes: FREEBUFF_MODES.map((mode) => ({
      id: mode.id,
      name: mode.name,
      description: mode.description,
    })),
    currentModeId: known ? currentModeId : DEFAULT_MODE_ID,
  };
}

export function pickerLabelForModel(modelId, models = FREEBUFF_MODELS) {
  const list = Array.isArray(models) && models.length > 0 ? models : FREEBUFF_MODELS;
  return list.find((model) => model.modelId === modelId)?.picker ?? null;
}

/** Turn CLI `/model` picker rows into catalog entries. */
export function parseModelRows(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const text = String(row ?? "").trim();
    if (!text) continue;
    // The row's first segment (before the first bullet) is the model name.
    const label = text.split(/[•·]/u)[0].trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "");
    const rest = text.slice(label.length).trim();
    out.push({
      modelId: slug || label,
      name: label,
      picker: label,
      description: rest ? rest.replace(/^[•·]\s*/u, "").trim() : "Freebuff model.",
    });
  }
  return out;
}

export function slugifyModelLabel(label) {
  return String(label).toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "");
}

export const REASONING_BY_MODE = {
  efficient: "Instant",
  balanced: "Default",
  powerful: "Max",
};