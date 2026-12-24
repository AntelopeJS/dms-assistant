import {
  Context,
  Controller,
  Get,
  HTTPResult,
  JSONBody,
  Parameter,
  Post,
  type RequestContext,
} from "@antelopejs/interface-api";
import { AuthOwnerOnly, AuthRawUser } from "@antelopejs/interface-dms/auth";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { HTTP_STATUS } from "../constants/http";
import { I18N_SECTIONS } from "../constants/i18n";
import { ROUTE_PREFIX } from "../constants/module";
import {
  buildQuery,
  type JsonBody,
  pathSegment,
  type QueryParams,
  type SidecarRequest,
} from "../sidecar";
import { i18nKey } from "../vocabulary";
import type {
  ChangeSetSummary,
  ChangeSetTableRow,
  SidecarList,
} from "../types";
import { actorName } from "./actor";
import { type FilterMappings, sidecarListParams } from "./list-query";
import { asIs, type RefusalAnswers, relay } from "./sidecar-results";
import {
  ANY_ANSWER,
  CHANGE_SET_PAGE_ANSWER,
  UNDO_PREVIEW_ANSWER,
} from "./sidecar-answers";
import {
  DROP_OVERLAPS_FIELD,
  INCLUDE_LATER_FIELD,
  undoConfirmDialog,
} from "./undo-confirm";

const CHANGES_PATH = "/changes";
const UNDONE_STATE = "undone";

const FILTERS: FilterMappings = {
  scope: { param: "scope" },
  state: { param: "state" },
};
/** Parameters the Changes view sends as they are, beside the table's filters. */
const DIRECT_PARAMS = Object.keys(FILTERS);

function changesParams(search: URLSearchParams): QueryParams {
  const direct: QueryParams = Object.fromEntries(
    DIRECT_PARAMS.map((name) => [name, search.get(name) ?? undefined]),
  );
  return { ...direct, ...sidecarListParams(search, FILTERS) };
}

/** What Undo may send: the dialog's choices to undo later sets too, and to drop the later lines that overlap. */
interface UndoBody {
  [INCLUDE_LATER_FIELD]?: boolean;
  [DROP_OVERLAPS_FIELD]?: boolean;
}

/** The sidecar answers 422 when later lines overlap; the dialog shows the refusal under the choice that lifts it. */
const UNDO_REFUSALS: RefusalAnswers = new Map([
  [
    HTTP_STATUS.UNPROCESSABLE,
    () =>
      new HTTPResult(HTTP_STATUS.UNPROCESSABLE, {
        field: DROP_OVERLAPS_FIELD,
        message: i18nKey(I18N_SECTIONS.ERRORS, "undo_overlaps"),
      }),
  ],
]);

const REDO_REFUSALS: RefusalAnswers = new Map([
  [
    HTTP_STATUS.UNPROCESSABLE,
    () =>
      new HTTPResult(HTTP_STATUS.UNPROCESSABLE, {
        message: i18nKey(I18N_SECTIONS.ERRORS, "redo_overlaps"),
      }),
  ],
]);

function changeSetPath(id: string, action = ""): string {
  const suffix = action ? `/${action}` : "";
  return `${CHANGES_PATH}/${pathSegment(id)}${suffix}`;
}

function tableRow(changeSet: ChangeSetSummary): ChangeSetTableRow {
  const isUndone = changeSet.state === UNDONE_STATE;
  return {
    ...changeSet,
    _id: changeSet.id,
    createdAt: new Date(changeSet.createdAtMs).toISOString(),
    filesCount: changeSet.files.length,
    diffstat: `${changeSet.files.length} · +${changeSet.added} −${changeSet.removed}`,
    stateDetail: isUndone ? changeSet.stateChangedBy : undefined,
  };
}

function tablePage(
  page: SidecarList<ChangeSetSummary>,
): SidecarList<ChangeSetTableRow> {
  return { results: page.results.map(tableRow), total: page.total };
}

/**
 * Change sets: the Changes page's source table, a set's detail and Undo preview, the dialog Undo asks in, and Undo / Redo stamped with
 * the signed-in user.
 */
@AuthOwnerOnly()
export class AIChangesController extends Controller(ROUTE_PREFIX) {
  @Get(CHANGES_PATH)
  list(
    @Context() ctx: RequestContext,
  ): Promise<SidecarList<ChangeSetTableRow> | HTTPResult> {
    const query = buildQuery(changesParams(ctx.url.searchParams));
    return relay(`${CHANGES_PATH}${query}`, CHANGE_SET_PAGE_ANSWER, tablePage);
  }

  @Get(`${CHANGES_PATH}/:id`)
  detail(
    @Parameter("id", "param") id: string,
  ): Promise<JsonBody | HTTPResult | undefined> {
    return relay(changeSetPath(id), ANY_ANSWER, asIs);
  }

  /** The chat's Undo preview: only later sets of conversations the signed-in user may use, the ones its undo takes along. */
  @Get(`${CHANGES_PATH}/:id/undo-preview`)
  undoPreview(
    @Parameter("id", "param") id: string,
    @AuthRawUser() user: User,
  ): Promise<JsonBody | HTTPResult | undefined> {
    const query = buildQuery({ viewer: user._id });
    return relay(
      `${changeSetPath(id, "undo-preview")}${query}`,
      ANY_ANSWER,
      asIs,
    );
  }

  @Get(`${CHANGES_PATH}/:id/undo-confirm`)
  undoConfirm(
    @Parameter("id", "param") id: string,
  ): Promise<ConfirmDialogSerialized | HTTPResult> {
    return relay(
      changeSetPath(id, "undo-preview"),
      UNDO_PREVIEW_ANSWER,
      undoConfirmDialog,
    );
  }

  @Post(`${CHANGES_PATH}/:id/undo`)
  undo(
    @Parameter("id", "param") id: string,
    @AuthRawUser() user: User,
    @JSONBody() body?: UndoBody,
  ): Promise<JsonBody | HTTPResult | undefined> {
    const request: SidecarRequest = {
      method: "POST",
      body: {
        includeLater: body?.[INCLUDE_LATER_FIELD] === true,
        dropOverlaps: body?.[DROP_OVERLAPS_FIELD] === true,
        actor: { userId: user._id, name: actorName(user) },
      },
    };
    return relay(
      changeSetPath(id, "undo"),
      ANY_ANSWER,
      asIs,
      request,
      UNDO_REFUSALS,
    );
  }

  @Post(`${CHANGES_PATH}/:id/redo`)
  redo(
    @Parameter("id", "param") id: string,
    @AuthRawUser() user: User,
  ): Promise<JsonBody | HTTPResult | undefined> {
    const request: SidecarRequest = {
      method: "POST",
      body: { actor: { userId: user._id, name: actorName(user) } },
    };
    return relay(
      changeSetPath(id, "redo"),
      ANY_ANSWER,
      asIs,
      request,
      REDO_REFUSALS,
    );
  }
}
