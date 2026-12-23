import {
  Controller,
  Get,
  type HTTPBody,
  HTTPResult,
  JSONBody,
  Parameter,
  Post,
} from "@antelopejs/interface-api";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import { z } from "zod";
import { HTTP_STATUS } from "../constants/http";
import { I18N_SECTIONS } from "../constants/i18n";
import { ROUTE_PREFIX } from "../constants/module";
import { i18nKey } from "../vocabulary";
import { isSidecarRunning } from "../lifecycle/spawn-sidecar";
import { OWNER_UI_HEADER, outsideOwnerUi } from "./owner-ui";
import { mayStartSidecar, type QueryValue } from "./query-text";
import {
  assistantUnavailable,
  type RefusalAnswers,
  relay,
} from "./sidecar-results";

const ONBOARDING_PATH = "/onboarding";
const CLAUDE_TOKEN_PATH = `${ONBOARDING_PATH}/claude-token`;
const PROVIDER_PATH = `${ONBOARDING_PATH}/provider`;
const ACP_CHECK_PATH = `${ONBOARDING_PATH}/acp-check`;
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * A provider's name. The sidecar lists the ACP agents and refuses a name it
 * does not know, so no agent is named here.
 */
const ProviderNameSchema = z.string().min(1);

const LoginSourceSchema = z.enum([
  "env",
  "saved",
  "claude-cli",
  "chatgpt",
  "agent-cli",
]);

const ProviderLoginSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("signed-out") }),
  z.object({ status: z.literal("unchecked") }),
  z.object({
    status: z.literal("signed-in"),
    source: LoginSourceSchema,
    email: z.string().optional(),
    plan: z.string().optional(),
  }),
  z.object({
    status: z.literal("expired"),
    source: LoginSourceSchema,
    email: z.string().optional(),
  }),
]);

/** One provider's status as the sidecar sends it: whether it can run, why not, and what the popup words it with. */
const ProviderStatusSchema = z.object({
  available: z.boolean(),
  reason: z.string().optional(),
  code: z.string().optional(),
  label: z.string().optional(),
  tier: z.enum(["native", "acp"]).optional(),
  signInCommand: z.string().optional(),
  npmPackage: z.string().optional(),
});

/** What the first-run popup reads: see `GET /onboarding` in the sidecar. */
const OnboardingStateSchema = z.object({
  bootId: z.string().min(1),
  provider: ProviderNameSchema,
  providers: z.record(z.string(), ProviderStatusSchema).optional(),
  logins: z
    .object({
      claude: ProviderLoginSchema,
      codex: ProviderLoginSchema,
    })
    .catchall(ProviderLoginSchema),
  codexLoginUrl: z.string().optional(),
});

/** The answer to a pasted token. It never carries the token. */
const ClaudeTokenCheckSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    email: z.string().optional(),
    plan: z.string().optional(),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(["rejected", "unreachable", "malformed", "unsaved"]),
  }),
]);

const ClaudeTokenBodySchema = z.object({ token: z.string() });
const ProviderBodySchema = z.object({ provider: ProviderNameSchema });

type OnboardingState = z.infer<typeof OnboardingStateSchema>;
type ClaudeTokenCheck = z.infer<typeof ClaudeTokenCheckSchema>;

function noStore(answer: HTTPResult | HTTPBody): HTTPResult {
  return HTTPResult.withHeaders(answer, NO_STORE);
}

function invalid(error: "missing_token" | "unknown_provider"): HTTPResult {
  return noStore(
    new HTTPResult(HTTP_STATUS.BAD_REQUEST, {
      message: i18nKey(I18N_SECTIONS.ERRORS, error),
    }),
  );
}

/**
 * The sidecar alone knows the providers and refuses a name it does not list
 * with 400: the route answers that refusal with its own translation key.
 */
const UNKNOWN_PROVIDER_REFUSALS: RefusalAnswers = new Map([
  [HTTP_STATUS.BAD_REQUEST, () => invalid("unknown_provider")],
]);

/**
 * The first-run popup's routes, relayed to the sidecar: where the assistant's
 * logins stand, a pasted Claude token (checked live, then saved), the
 * provider the assistant runs on, and the sign-in check of an ACP agent. Answers are never cached, and none carries
 * a token.
 */
@AuthOwnerOnly()
export class AIOnboardingController extends Controller(ROUTE_PREFIX) {
  /** With `start=false`, a sleeping sidecar stays asleep and the answer is 503. */
  @Get(ONBOARDING_PATH)
  async state(
    @Parameter("start", "query") start?: QueryValue,
  ): Promise<HTTPResult> {
    if (!mayStartSidecar(start) && !isSidecarRunning()) {
      return noStore(assistantUnavailable());
    }
    return noStore(
      await relay<OnboardingState, OnboardingState>(
        ONBOARDING_PATH,
        OnboardingStateSchema,
        (state) => state,
      ),
    );
  }

  @Post(CLAUDE_TOKEN_PATH)
  async claudeToken(
    @JSONBody() body?: unknown,
    @Parameter(OWNER_UI_HEADER, "header") marker?: string,
  ): Promise<HTTPResult> {
    const refused = outsideOwnerUi(marker);
    if (refused) return refused;
    const parsed = ClaudeTokenBodySchema.safeParse(body);
    if (!parsed.success) return invalid("missing_token");
    return noStore(
      await relay<ClaudeTokenCheck, ClaudeTokenCheck>(
        CLAUDE_TOKEN_PATH,
        ClaudeTokenCheckSchema,
        (check) => check,
        { method: "POST", body: parsed.data },
      ),
    );
  }

  /** Has the sidecar start an ACP agent to see whether it is signed in. */
  @Post(ACP_CHECK_PATH)
  async acpCheck(@JSONBody() body?: unknown): Promise<HTTPResult> {
    const parsed = ProviderBodySchema.safeParse(body);
    if (!parsed.success) return invalid("unknown_provider");
    return noStore(
      await relay<OnboardingState, OnboardingState>(
        ACP_CHECK_PATH,
        OnboardingStateSchema,
        (state) => state,
        { method: "POST", body: parsed.data },
        UNKNOWN_PROVIDER_REFUSALS,
      ),
    );
  }

  @Post(PROVIDER_PATH)
  async provider(@JSONBody() body?: unknown): Promise<HTTPResult> {
    const parsed = ProviderBodySchema.safeParse(body);
    if (!parsed.success) return invalid("unknown_provider");
    return noStore(
      await relay<OnboardingState, OnboardingState>(
        PROVIDER_PATH,
        OnboardingStateSchema,
        (state) => state,
        { method: "POST", body: parsed.data },
        UNKNOWN_PROVIDER_REFUSALS,
      ),
    );
  }
}
