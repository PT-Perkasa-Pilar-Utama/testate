/**
 * Testate Core's one agent token (docs/decisions/2026-12-09-testate-core.md, Q8): a viewer agent
 * token scoped to the Inspect project, with no creating user, minted and rotated by
 * `testate token new|rotate`. Core has no caller to check a role against, so these fixed rules
 * stand in for `createToken`'s; the secret and the expiry come from the same place.
 */
import { AppError } from "../../lib/http/index.ts";
import type { AuditService } from "../audit/audit.service.ts";
import type { AuthRepository, TokenRecord } from "./auth.repository.ts";
import { AGENT_DEFAULT_EXPIRY_MS, mintTokenSecret } from "./auth.tokens.ts";

export const CORE_TOKEN_NAME = "testate-core";

export type CoreTokenDeps = {
  repo: Pick<AuthRepository, "insertToken" | "listTokens" | "revokeToken">;
  audit: Pick<AuditService, "record">;
  now: () => Date;
};

export type CoreTokenIssue = { token: string; record: TokenRecord; revoked: TokenRecord | null };

/** The Core token that still answers: not revoked and not expired. The scope gate allows one. */
function activeCoreToken(deps: CoreTokenDeps): TokenRecord | null {
  const now = deps.now().getTime();
  const live = deps.repo
    .listTokens({
      kind: "agent",
      revoked: false,
      sort: "created_at",
      order: "desc",
      q: CORE_TOKEN_NAME,
    })
    .filter(
      (token) =>
        token.name === CORE_TOKEN_NAME &&
        (token.expires_at === null || new Date(token.expires_at).getTime() > now)
    );
  return live[0] ?? null;
}

/**
 * `new` refuses while a Core token answers; `rotate` revokes it first. Either way the secret is
 * returned once and never stored.
 */
export function issueCoreToken(
  deps: CoreTokenDeps,
  inspectId: string,
  action: "new" | "rotate"
): CoreTokenIssue {
  const current = activeCoreToken(deps);
  if (current !== null && action === "new")
    throw new AppError(
      "CONFLICT",
      "a Core token already exists; run testate token rotate for a new one"
    );
  const at = deps.now();
  if (current !== null) {
    deps.repo.revokeToken(current.id, at.toISOString());
    deps.audit.record({
      actor: null,
      action: "token.revoked",
      target_type: "api_token",
      target_id: current.id,
      target_label: current.name,
      details: { name: current.name, rotated: true },
      outcome: "succeeded",
    });
  }
  const { secret, token_hash, prefix } = mintTokenSecret();
  const record = deps.repo.insertToken({
    id: Bun.randomUUIDv7(),
    name: CORE_TOKEN_NAME,
    role: "viewer",
    kind: "agent",
    project_ids: [inspectId],
    token_hash,
    prefix,
    created_by: null,
    expires_at: new Date(at.getTime() + AGENT_DEFAULT_EXPIRY_MS).toISOString(),
    created_at: at.toISOString(),
  });
  deps.audit.record({
    actor: null,
    action: "token.created",
    target_type: "api_token",
    target_id: record.id,
    target_label: record.name,
    details: { name: record.name, kind: record.kind, role: record.role },
    outcome: "succeeded",
  });
  return { token: secret, record, revoked: current };
}
