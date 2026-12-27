import { randomUUID } from "node:crypto";
import type { RuleKind } from "../constants/audit.js";
import type { ActiveRuleType } from "../protocol/events.js";
import type { PermissionRuleType } from "../protocol/messages.js";
import type { ToolItem } from "../protocol/tool-items.js";
import { isCommandCovered } from "./command-analysis.js";
import { isWithinDirectory } from "./edit-targets.js";
import { editedPaths } from "./item-kinds.js";
import { hostOf } from "./permission-preview.js";
import { writeTarget } from "./write-target.js";

const RULE_LABELS: Record<RuleKind, (value: string) => string> = {
  file: (value) => `Edits to ${value}`,
  directory: (value) => `Edits under ${value === "." ? "the project" : value}`,
  command: (value) => `Commands starting with "${value}"`,
  domain: (value) => `Requests to ${value}`,
};

interface RuleSubject {
  item: ToolItem;
  hostProjectRoot: string;
}

/** A rule, and for one on edits the real location its value named when the person allowed it. */
interface StandingRule {
  active: ActiveRuleType;
  allowedTarget: string | undefined;
}

/** The standing "allow" rules of every conversation, kept in memory only. */
export interface PermissionRuleStore {
  /**
   * Keeps `rule`. One on edits allows the place its value leads to now, through
   * every link: a link that leads elsewhere later does not take the rule along.
   */
  add(
    conversationId: string,
    rule: PermissionRuleType,
    hostProjectRoot: string,
  ): ActiveRuleType;
  revoke(conversationId: string, ruleId: string): boolean;
  list(conversationId: string): ActiveRuleType[];
  matches(conversationId: string, subject: RuleSubject): boolean;
  forget(conversationId: string): void;
}

type RuleMatcher = (
  rules: readonly StandingRule[],
  subject: RuleSubject,
) => boolean;

function valuesOf(rules: readonly StandingRule[], kind: RuleKind): string[] {
  return rules
    .filter(({ active }) => active.kind === kind)
    .map(({ active }) => active.value);
}

function allowsWriteTo(rule: StandingRule, target: string): boolean {
  const { active, allowedTarget } = rule;
  if (allowedTarget === undefined) return false;
  return active.kind === "directory"
    ? isWithinDirectory(allowedTarget, target)
    : target === allowedTarget;
}

function matchesEditRules(
  rules: readonly StandingRule[],
  subject: RuleSubject,
): boolean {
  const targets = editedPaths(subject.item).map((path) =>
    writeTarget(path, subject.hostProjectRoot),
  );
  return (
    targets.length > 0 &&
    targets.every(
      (target) =>
        target !== undefined &&
        rules.some((rule) => allowsWriteTo(rule, target)),
    )
  );
}

function matchesCommandRules(
  rules: readonly StandingRule[],
  subject: RuleSubject,
): boolean {
  const { item } = subject;
  if (item.type !== "command") return false;
  return isCommandCovered(item.command, valuesOf(rules, "command"));
}

function matchesDomainRules(
  rules: readonly StandingRule[],
  subject: RuleSubject,
): boolean {
  const { item } = subject;
  if (item.type !== "web_fetch") return false;
  const host = hostOf(item.url);
  return host !== null && valuesOf(rules, "domain").includes(host);
}

const RULE_MATCHERS: readonly RuleMatcher[] = [
  matchesEditRules,
  matchesCommandRules,
  matchesDomainRules,
];

function ruleLabel(rule: PermissionRuleType): string {
  return RULE_LABELS[rule.kind](rule.value);
}

function editTargetOf(
  rule: PermissionRuleType,
  hostProjectRoot: string,
): string | undefined {
  return rule.kind === "file" || rule.kind === "directory"
    ? writeTarget(rule.value, hostProjectRoot)
    : undefined;
}

export function isSameRule(a: PermissionRuleType, b: PermissionRuleType) {
  return a.kind === b.kind && a.value === b.value;
}

export function createPermissionRuleStore(): PermissionRuleStore {
  const byConversation = new Map<string, StandingRule[]>();
  const rulesOf = (conversationId: string): StandingRule[] =>
    byConversation.get(conversationId) ?? [];
  return {
    add(conversationId, rule, hostProjectRoot) {
      const allowedTarget = editTargetOf(rule, hostProjectRoot);
      const existing = rulesOf(conversationId).find((r) =>
        isSameRule(r.active, rule),
      );
      if (existing !== undefined) {
        existing.allowedTarget = allowedTarget;
        return existing.active;
      }
      const active: ActiveRuleType = {
        id: randomUUID(),
        kind: rule.kind,
        value: rule.value,
        label: ruleLabel(rule),
        createdAtMs: Date.now(),
      };
      byConversation.set(conversationId, [
        ...rulesOf(conversationId),
        { active, allowedTarget },
      ]);
      return active;
    },
    revoke(conversationId, ruleId) {
      const rules = rulesOf(conversationId);
      const next = rules.filter(({ active }) => active.id !== ruleId);
      byConversation.set(conversationId, next);
      return next.length !== rules.length;
    },
    list: (conversationId) =>
      rulesOf(conversationId).map(({ active }) => active),
    matches(conversationId, subject) {
      const rules = rulesOf(conversationId);
      if (rules.length === 0) return false;
      return RULE_MATCHERS.some((matcher) => matcher(rules, subject));
    },
    forget(conversationId) {
      byConversation.delete(conversationId);
    },
  };
}
