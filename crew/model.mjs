/**
 * The model the Omega agents run on.
 *
 * Set OMEGA_LIVE_MODEL (for example `openai:gpt-4o-mini`) and the agents think with that model.
 * With no model named, the same three agents run on Omega's deterministic offline model, so the
 * crew, its checkpoints and its tests work with no key and no network. The log always says which
 * one is in use.
 */
import { createProviderFromModel } from "@future-agi/omega-core";
import { functionModel } from "@future-agi/omega-core/testing";
import { offlineAnswer } from "./agents.mjs";

export const OFFLINE_MODEL_ID = "night-shift-offline";

/**
 * @param {{spec?: string, log: {line: (tag: string, message: string) => void}}} options
 */
export function resolveModel(options) {
  const { spec, log } = options;
  if (spec !== undefined && spec !== "") {
    const provider = createProviderFromModel(spec);
    log.line("model", `agents think with ${provider.id}`);
    return provider;
  }
  log.line("model", `agents think with the offline model ${OFFLINE_MODEL_ID} (set OMEGA_LIVE_MODEL to use a real one)`);
  return functionModel({ id: OFFLINE_MODEL_ID, respond: offlineAnswer });
}
