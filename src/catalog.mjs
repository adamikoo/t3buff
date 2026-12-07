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
  {
    modelId: "deepseek-v4-1-flash-10-17",
    name: "DeepSeek V4.1 Flash 10/17",
    picker: "DeepSeek V4.1 Flash 10/17",
    description: "low · Smart & Fast · Images",
  },
  {
    modelId: "muse-spark-1-3",
    name: "Muse Spark 1.3",
    picker: "Muse Spark 1.3",
    description: "high · Falls back when busy",
  },
  {
    modelId: "glm-5-3-flash",
    name: "GLM 5.3 Flash",
    picker: "GLM 5.3 Flash",
    description: "high · Deep reasoning · Images",
  },
];

export const DEFAULT_MODEL_ID = "deepseek-v4-1-flash-10-17";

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