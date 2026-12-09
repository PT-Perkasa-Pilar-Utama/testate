/**
 * The MCP endpoint's handlers: the service, the tools over every module they read, and the rate
 * limits. Composition only, kept out of index.ts so the root stays under its line count.
 */
import { createAgentHandlers } from "./modules/agent/agent.handler.ts";
import type { AgentHandlerDeps, AgentHandlers } from "./modules/agent/agent.handler.ts";
import { coreAgentGuide } from "./modules/agent/agent.guide.ts";
import { createAgentService } from "./modules/agent/agent.service.ts";
import { createAgentTools } from "./modules/agent/agent.tools.ts";
import type { CoreToolDeps } from "./modules/agent/agent.tools.ts";
import type { AgentToolDeps } from "./modules/agent/agent.catalog.ts";
import { VERSION } from "./version.ts";

export function agentHandlers(tools: AgentToolDeps, deps: AgentHandlerDeps): AgentHandlers {
  const runtime = createAgentTools({ mode: "full", deps: tools });
  return createAgentHandlers(createAgentService(VERSION), runtime, deps);
}

/** Testate Core's endpoint: the read set alone, answering `help` with Core's guide (Q5). */
export function coreAgentHandlers(
  tools: Omit<CoreToolDeps, "guide">,
  deps: AgentHandlerDeps
): AgentHandlers {
  const runtime = createAgentTools({ mode: "core", deps: { ...tools, guide: coreAgentGuide } });
  return createAgentHandlers(createAgentService(VERSION), runtime, deps);
}
