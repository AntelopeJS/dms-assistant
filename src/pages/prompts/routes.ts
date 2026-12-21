import {
  Context,
  Controller,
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
import { authorizeAssistantUser } from "../../assistant/permission";
import { I18N_SECTIONS } from "../../constants/i18n";
import { ROUTE_PREFIX } from "../../constants/module";
import { PROMPT_ID_PARAM } from "../../constants/prompts";
import { type QueryValue, queryText } from "../../routes/query-text";
import {
  parsePromptBody,
  type PromptOwner,
  type PromptService,
  promptService,
  promptView,
  type SavedPromptView,
} from "../../prompts/service";
import { memberTimeZone } from "../../prompts/time-zone";
import { i18nKey } from "../../vocabulary";
import {
  draftFormValues,
  type PromptFormBody,
  type PromptFormValues,
  parsePromptForm,
  type PromptRow,
  promptBodyOfForm,
  promptFormValues,
  promptRow,
} from "./rows";

const HTTP_NOT_FOUND = 404;

/** Where the Prompts page reads its rows and sends its forms. */
const PROMPTS_PAGE_ROUTE_PREFIX = `${ROUTE_PREFIX}/prompts-page`;
const ROW = `/rows/:${PROMPT_ID_PARAM}`;

interface PromptRowList {
  results: PromptRow[];
  total: number;
}

function notFound(): HTTPResult {
  return new HTTPResult(HTTP_NOT_FOUND, {
    code: "not_found",
    message: i18nKey(I18N_SECTIONS.ERRORS, "prompt", "not_found"),
  });
}

/**
 * What the Prompts page asks of a member's saved prompts, over the service
 * the `/ai/prompts` routes answer from: rows flattened for its table, values
 * spread into fields for its forms, and those forms' bodies turned back into
 * the service's.
 */
export interface PromptsPageData {
  list(owner: PromptOwner, search?: string): Promise<PromptRowList>;
  draft(owner: PromptOwner): PromptFormValues;
  /** @throws HTTPResult 404 when the prompt is not the member's */
  values(owner: PromptOwner, id: string): Promise<PromptFormValues>;
  /** @throws HTTPResult 400, 409, 422 as the service does */
  create(owner: PromptOwner, body: PromptFormBody): Promise<SavedPromptView>;
  /** @throws HTTPResult 400, 404, 409, 422 as the service does */
  update(
    owner: PromptOwner,
    id: string,
    body: PromptFormBody,
  ): Promise<SavedPromptView>;
}

export function createPromptsPageData(service: PromptService): PromptsPageData {
  const values = async (
    owner: PromptOwner,
    id: string,
  ): Promise<PromptFormValues> => {
    const record = await service.findOwn(owner, id);
    if (record === undefined) throw notFound();
    return promptFormValues(promptView(record), owner.timeZone);
  };
  return {
    async list(owner, search) {
      const page = await service.list(owner, search);
      return { results: page.results.map(promptRow), total: page.total };
    },
    draft: (owner) => draftFormValues(owner.timeZone),
    values,
    create: (owner, body) =>
      service.create(
        owner,
        parsePromptBody(
          promptBodyOfForm(body, draftFormValues(owner.timeZone)),
        ),
      ),
    async update(owner, id, body) {
      const opened = await values(owner, id);
      return service.update(
        owner,
        id,
        parsePromptBody(promptBodyOfForm(body, opened)),
      );
    },
  };
}

const pageData = createPromptsPageData(promptService);

async function ownerOf(ctx: RequestContext, user: User): Promise<PromptOwner> {
  const { tenantId } = await authorizeAssistantUser(ctx, user);
  return {
    userId: user._id,
    tenantId,
    timeZone: memberTimeZone(user, ctx.rawRequest?.headers?.cookie),
  };
}

/**
 * The Prompts page's data controller. Each route checks, as the saved
 * prompts routes do, that the member may use the assistant in their tenant,
 * and reads only their own prompts.
 */
export class AIPromptsPageController extends Controller(
  PROMPTS_PAGE_ROUTE_PREFIX,
) {
  @Get("/rows")
  async list(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter("search", "query") search: QueryValue,
  ): Promise<PromptRowList> {
    return pageData.list(await ownerOf(ctx, user), queryText(search));
  }

  @Get("/draft")
  async draft(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
  ): Promise<PromptFormValues> {
    return pageData.draft(await ownerOf(ctx, user));
  }

  @Get(ROW)
  async values(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter(PROMPT_ID_PARAM, "param") id: string,
  ): Promise<PromptFormValues> {
    return pageData.values(await ownerOf(ctx, user), id);
  }

  @Post("/rows")
  async create(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @JSONBody() body: unknown,
  ): Promise<SavedPromptView> {
    return pageData.create(await ownerOf(ctx, user), parsePromptForm(body));
  }

  @Put(ROW)
  async update(
    @Context() ctx: RequestContext,
    @AuthUser() user: User,
    @Parameter(PROMPT_ID_PARAM, "param") id: string,
    @JSONBody() body: unknown,
  ): Promise<SavedPromptView> {
    return pageData.update(await ownerOf(ctx, user), id, parsePromptForm(body));
  }
}
