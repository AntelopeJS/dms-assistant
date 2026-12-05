import { z } from "zod";
import type { AcpSettingsObject } from "../../constants/acp-agents.js";
import { type JsonValue, JsonValueSchema } from "../../protocol/json.js";

const BYTE_ORDER_MARK = "﻿";
const ObjectSchema = z.record(z.string(), JsonValueSchema);

interface Scan {
  out: string;
  index: number;
}

function copyString(text: string, scan: Scan): void {
  scan.out += text[scan.index];
  scan.index += 1;
  while (scan.index < text.length) {
    const char = text[scan.index];
    scan.out += char;
    scan.index += 1;
    if (char === "\\" && scan.index < text.length) {
      scan.out += text[scan.index];
      scan.index += 1;
    } else if (char === '"') {
      return;
    }
  }
}

function skipLineComment(text: string, scan: Scan): void {
  while (scan.index < text.length && text[scan.index] !== "\n") scan.index += 1;
}

function skipBlockComment(text: string, scan: Scan): void {
  const end = text.indexOf("*/", scan.index + 2);
  scan.index = end === -1 ? text.length : end + 2;
}

/** The text without the `//` and block comments that sit outside its strings. */
export function stripJsonComments(text: string): string {
  const scan: Scan = { out: "", index: 0 };
  while (scan.index < text.length) {
    const pair = text.slice(scan.index, scan.index + 2);
    if (text[scan.index] === '"') copyString(text, scan);
    else if (pair === "//") skipLineComment(text, scan);
    else if (pair === "/*") skipBlockComment(text, scan);
    else {
      scan.out += text[scan.index];
      scan.index += 1;
    }
  }
  return scan.out;
}

/** Parses a settings file, which may hold comments, as an agent's own reader does. Throws when it is no JSON object. */
export function parseSettingsFile(text: string): AcpSettingsObject {
  const bare = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  return ObjectSchema.parse(JSON.parse(stripJsonComments(bare)));
}

function isObject(value: JsonValue | undefined): value is AcpSettingsObject {
  return ObjectSchema.safeParse(value).success && !Array.isArray(value);
}

function mergeArrays(
  owner: readonly JsonValue[],
  switchItems: readonly JsonValue[],
): JsonValue[] {
  const seen = new Set<string>();
  return [...owner, ...switchItems].filter((item) => {
    const key = JSON.stringify(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The owner's value with the switch merged over it: objects member by member,
 * arrays joined without a duplicate, anything else replaced by the switch's.
 */
export function mergeSwitch(
  owner: JsonValue | undefined,
  switchValue: JsonValue,
): JsonValue {
  if (Array.isArray(owner) && Array.isArray(switchValue)) {
    return mergeArrays(owner, switchValue);
  }
  if (isObject(owner) && isObject(switchValue)) {
    const merged: AcpSettingsObject = { ...owner };
    for (const [key, value] of Object.entries(switchValue)) {
      merged[key] = mergeSwitch(owner[key], value);
    }
    return merged;
  }
  return switchValue;
}
