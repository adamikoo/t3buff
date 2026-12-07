import { randomUUID } from "node:crypto";

/**
 * Agent Client Protocol v1 over newline-delimited JSON-RPC. Stdout carries the
 * protocol only; everything a person should read goes to stderr.
 */

const PROTOCOL_VERSION = 1;

export const ACP_METHOD_NOT_FOUND = -32601;
export const ACP_INVALID_PARAMS = -32602;
export const ACP_INTERNAL_ERROR = -32603;

export function createAcpServer({ backend, version = "0.1.0", notify, log = () => {} }) {
  const sessions = new Map();
  const catalog = backend.catalog ?? null;

  async function sessionFor(params) {
    const id = params?.sessionId;
    if (typeof id !== "string" || id.length === 0) {
      throw rpcError(ACP_INVALID_PARAMS, "sessionId is required.");
    }
    const session = sessions.get(id);
    if (!session) throw rpcError(ACP_INVALID_PARAMS, `Unknown session ${id}.`);
    return session;
  }

  const methods = {
    initialize() {
      return {
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: {
          promptCapabilities: { embeddedContext: true, image: false, audio: false },
          loadSession: false,
        },
        authMethods: [],
        agentInfo: { name: "Freebuff", version },
      };
    },

    authenticate() {
      // Freebuff owns sign-in; there is nothing for a client to send.
      return {};
    },

    async "session/new"(params) {
      const cwd = typeof params?.cwd === "string" && params.cwd.length > 0 ? params.cwd : process.cwd();
      const handle = await backend.createSession({ cwd });
      const sessionId = randomUUID();
      sessions.set(sessionId, {
        handle,
        cwd,
        abort: new AbortController(),
        modelId: catalog?.models.currentModelId,
        modeId: catalog?.modes.currentModeId,
      });
      log(`session ${sessionId} plays Freebuff session ${handle}`);
      return {
        sessionId,
        ...(catalog
          ? {
              models: {
                availableModels: catalog.models.availableModels,
                currentModelId: catalog.models.currentModelId,
              },
              modes: {
                availableModes: catalog.modes.availableModes,
                currentModeId: catalog.modes.currentModeId,
              },
            }
          : {}),
      };
    },

    async "session/prompt"(params) {
      const session = await sessionFor(params);
      const text = promptText(params?.prompt);
      if (text.length === 0) throw rpcError(ACP_INVALID_PARAMS, "A prompt needs at least one text block.");
      session.abort = new AbortController();
      let controllerKnown = true;
      const result = await backend.prompt({
        handle: session.handle,
        text,
        modelId: session.modelId,
        modeId: session.modeId,
        signal: session.abort.signal,
        onText: (chunk) => {
          // A cancelled turn must not keep narrating after the stop reason went out.
          if (!controllerKnown) return;
          notify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: params.sessionId,
              update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } },
            },
          });
        },
      });
      controllerKnown = false;
      return { stopReason: result.stopReason ?? "end_turn" };
    },

    async "session/cancel"(params) {
      const session = sessions.get(params?.sessionId);
      if (!session) return {};
      session.abort?.abort();
      await backend.cancel?.(session.handle);
      return {};
    },

    async "session/set_model"(params) {
      const session = await sessionFor(params);
      const modelId = params?.modelId;
      const known = catalog?.models.availableModels.some((model) => model.modelId === modelId);
      if (!known) throw rpcError(ACP_INVALID_PARAMS, `Unknown model ${String(modelId)}.`);
      session.modelId = modelId;
      return { modelId };
    },

    async "session/set_mode"(params) {
      const session = await sessionFor(params);
      const modeId = params?.modeId;
      const known = catalog?.modes.availableModes.some((mode) => mode.id === modeId);
      if (!known) throw rpcError(ACP_INVALID_PARAMS, `Unknown mode ${String(modeId)}.`);
      session.modeId = modeId;
      return { modeId };
    },
  };

  async function handle(message) {
    if (!message || typeof message !== "object") return null;
    const { id, method, params } = message;
    if (typeof method !== "string") return null;
    const handler = methods[method];
    const isRequest = id !== undefined && id !== null;

    if (!handler) {
      return isRequest ? failure(id, ACP_METHOD_NOT_FOUND, `Unknown method ${method}.`) : null;
    }
    try {
      const result = await handler(params);
      return isRequest ? { jsonrpc: "2.0", id, result } : null;
    } catch (error) {
      if (!isRequest) {
        log(`${method} failed: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      }
      const code = Number.isInteger(error?.rpcCode) ? error.rpcCode : ACP_INTERNAL_ERROR;
      const messageText = error instanceof Error ? error.message : String(error);
      const wantLaunch = error?.launchIdRequired === true;
      return {
        ...failure(id, code, messageText),
        ...(wantLaunch ? { data: { launchIdRequired: true } } : {}),
      };
    }
  }

  return { handle, sessions };
}

export function rpcError(code, message) {
  const error = new Error(message);
  error.rpcCode = code;
  return error;
}

function failure(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** Text, links and embedded resources all reach Freebuff as prompt text. */
export function promptText(prompt) {
  if (!Array.isArray(prompt)) return "";
  const parts = [];
  for (const block of prompt) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
    else if (block.type === "resource_link" && typeof block.uri === "string") {
      parts.push(`\n@${block.uri}${typeof block.name === "string" ? ` (${block.name})` : ""}`);
    } else if (block.type === "resource" && typeof block.resource?.text === "string") {
      const uri = typeof block.resource.uri === "string" ? block.resource.uri : "resource";
      parts.push(`\n${uri}\n${block.resource.text}`);
    }
  }
  return parts.join("\n").trim();
}
