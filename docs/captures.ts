import { defineScenes } from "@antelopejs/tooling-configs/capture";

const DASHBOARD = "/helio/dashboard";
const MOCKUP = "/mockup?name=helio-ops";
const OPEN_PIN = '[data-dms-mockup-pin="split-installations"]';

/**
 * The screenshots of the dms-assistant docs, taken on the Helio demo by `pnpm docs:capture`. The Helio setup
 * runs first and creates the owner every other scene is signed in as. The scenes run in order on one demo:
 * the mockup scenes come first, then `ai-mockups-empty` deletes the demo's mockup, since the Mockups page
 * shows its empty state only once the project holds none.
 */
export default defineScenes([
  {
    id: "onboarding",
    route: "/onboarding?token=helio-capture-setup-token",
    setup: true,
    steps: [
      { action: "fill", selector: 'input[name="name"]', value: "Helio" },
      {
        action: "click",
        selector: 'button:has-text("Continue to administrator")',
      },
      { action: "wait", selector: 'input[name="firstName"]' },
      { action: "fill", selector: 'input[name="firstName"]', value: "Sophie" },
      { action: "fill", selector: 'input[name="lastName"]', value: "Lambert" },
      {
        action: "fill",
        selector: 'input[name="email"]',
        value: "sophie.lambert@helio.be",
      },
      {
        action: "fill",
        selector: 'input[name="password"]',
        value: "HelioDocs2026!",
      },
      {
        action: "click",
        selector: 'button:has-text("Create administrator account")',
      },
      { action: "wait", selector: 'button:has-text("Open the dashboard")' },
      { action: "click", selector: 'button:has-text("Open the dashboard")' },
    ],
  },
  {
    id: "ai-mockups",
    route: "/mockups",
    steps: [{ action: "wait", selector: 'text="Helio operations"' }],
    output: "docs/images/captures/ai-mockups.webp",
  },
  {
    id: "ai-mockup-overview",
    route: MOCKUP,
    steps: [{ action: "wait", selector: "[data-dms-mockup-overview-frame]" }],
    output: "docs/images/captures/ai-mockup-overview.webp",
  },
  {
    id: "ai-mockup-comment",
    route: `${MOCKUP}&page=overview`,
    steps: [
      { action: "click", selector: OPEN_PIN },
      { action: "wait", selector: "[data-dms-mockup-pin-card]" },
    ],
    output: "docs/images/captures/ai-mockup-comment.webp",
  },
  {
    id: "ai-mockup-resolve-bar",
    route: `${MOCKUP}&page=overview`,
    steps: [{ action: "wait", selector: "[data-dms-mockup-resolve-bar]" }],
    crop: "[data-dms-mockup-resolve-bar]",
    output: "docs/images/captures/ai-mockup-resolve-bar.webp",
  },
  {
    id: "ai-mockups-empty",
    route: "/mockups",
    steps: [
      {
        action: "click",
        selector: '[data-dms-mockup-card="helio-ops"] [data-dms-mockup-menu]',
      },
      { action: "click", selector: 'text="Delete"' },
      { action: "wait", selector: '[data-confirm-action="confirm"]' },
      { action: "press", key: "Tab" },
      { action: "press", key: "Enter" },
      { action: "wait", selector: "div > button[data-dms-mockup-new]" },
    ],
    output: "docs/images/captures/ai-mockups-empty.webp",
  },
  {
    id: "ai-changes",
    route: "/modules/ai/changes",
    output: "docs/images/captures/ai-changes.webp",
  },
  {
    id: "ai-activity",
    route: "/modules/ai/activity",
    output: "docs/images/captures/ai-activity.webp",
  },
  {
    id: "ai-settings",
    route: "/modules/ai/settings",
    output: "docs/images/captures/ai-settings.webp",
  },
  {
    id: "ai-chat-empty",
    route: DASHBOARD,
    steps: [
      { action: "wait", selector: ".apexcharts-canvas" },
      { action: "press", key: "Control+Shift+K" },
      { action: "wait", selector: ".cb-empty" },
    ],
    output: "docs/images/captures/ai-chat-empty.webp",
  },
  {
    id: "ai-palette",
    route: DASHBOARD,
    steps: [
      { action: "wait", selector: ".apexcharts-canvas" },
      { action: "press", key: "Control+k" },
      { action: "wait", selector: '[role="dialog"] input' },
      { action: "press", key: "Tab" },
    ],
    crop: '[role="dialog"]',
    output: "docs/images/captures/ai-palette.webp",
  },
]);
