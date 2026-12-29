import { afterEach, expect, it } from "vitest";
import { isStarterPacksEnabled, STARTER_PACKS_SWITCH_KEY } from "../starterPacksSwitch";

afterEach(() => localStorage.removeItem(STARTER_PACKS_SWITCH_KEY));

it("is on by default, and one computer can turn it off or on", () => {
  expect(isStarterPacksEnabled()).toBe(true);
  localStorage.setItem(STARTER_PACKS_SWITCH_KEY, "on");
  expect(isStarterPacksEnabled()).toBe(true);
  localStorage.setItem(STARTER_PACKS_SWITCH_KEY, "off");
  expect(isStarterPacksEnabled()).toBe(false);
});
