import {
  Context,
  Controller,
  Delete,
  Get,
  HTTPResult,
  JSONBody,
  Parameter,
  Post,
  Put,
  type RequestContext,
} from "@antelopejs/interface-api";
import { AuthUser } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { authorizeAssistantUser } from "../assistant/permission";
import {
  PROMPT_ID_PARAM,
  PROMPT_ROUTES,
  PROMPTS_ROUTE_PREFIX,
} from "../constants/prompts";
import {
  parsePromptBody,
  type PromptOwner,
  promptService,
  type SavedPromptList,
  type SavedPromptView,
} from "../prompts/service";
import { memberTimeZone } from "../prompts/time-zone";
import { type QueryValue, queryText } from "./query-text";

const HTTP_NO_CONTENT = 204;

/** The member a request acts for, once they may use the assistant in their tenant. */
async function ownerOf(ctx: RequestContext, user: User): Promise<PromptOwner> {
  const { tenantId } = await authorizeAssistantUser(ctx, user);
  return {
    userId: user._id,
    tenantId,
    timeZone: memberTimeZone(user, ctx.rawRequest?.headers?.cookie),
  };
}

/**
 * A member's saved prompts and their schedules. Open to every member holding
 * the assistant permission in their tenant; each reads and writes only their
 * own prompts, and another member's id answers 404.
 */
export class AIPromptsController extends Controller(PROMPTS_ROUTE_PREFIX) {
  @Get("")
  async list(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter("search", "query") search: QueryValue,
  ): Promise<SavedPromptList> {
    return promptService.list(await ownerOf(ctx, user), queryText(search));
  }

  @Post("")
  async create(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @JSONBody() body: unknown,
  ): Promise<SavedPromptView> {
    const owner = await ownerOf(ctx, user);
    return promptService.create(owner, parsePromptBody(body));
  }

  @Put(PROMPT_ROUTES.ONE)
  async update(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter(PROMPT_ID_PARAM, "param") id: string,
    @JSONBody() body: unknown,
  ): Promise<SavedPromptView> {
    const owner = await ownerOf(ctx, user);
    return promptService.update(owner, id, parsePromptBody(body));
  }

  @Delete(PROMPT_ROUTES.ONE)
  async remove(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter(PROMPT_ID_PARAM, "param") id: string,
  ): Promise<HTTPResult> {
    await promptService.remove(await ownerOf(ctx, user), id);
    return new HTTPResult(HTTP_NO_CONTENT);
  }

  @Post(PROMPT_ROUTES.PAUSE)
  async pause(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter(PROMPT_ID_PARAM, "param") id: string,
  ): Promise<SavedPromptView> {
    return promptService.pause(await ownerOf(ctx, user), id);
  }

  /** The guard re-checks the assistant permission before the schedule runs again. */
  @Post(PROMPT_ROUTES.RESUME)
  async resume(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter(PROMPT_ID_PARAM, "param") id: string,
  ): Promise<SavedPromptView> {
    return promptService.resume(await ownerOf(ctx, user), id);
  }
}
