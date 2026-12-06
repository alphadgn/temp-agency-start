import { expect, it } from "vitest";
import { notificationSwipeAction, swipeAxis } from "../notification-swipe";

it("left swipe deletes and right swipe marks read", () => {
  expect(notificationSwipeAction(-100, 400)).toBe("delete");
  expect(notificationSwipeAction(100, 400)).toBe("read");
});
it("short swipes and the opening cue do not commit", () => {
  expect(notificationSwipeAction(-64, 360)).toBeNull();
  expect(notificationSwipeAction(64, 360)).toBeNull();
  expect(notificationSwipeAction(89, 400)).toBeNull();
});
it("threshold scales down for narrow phone cards", () => {
  expect(notificationSwipeAction(-60, 200)).toBe("delete");
  expect(notificationSwipeAction(59, 200)).toBeNull();
});
it("vertical scrolling and diagonal scrolling are not swipe actions", () => {
  expect(swipeAxis(8, 3)).toBeNull();
  expect(swipeAxis(30, 90)).toBe("vertical");
  expect(swipeAxis(60, 60)).toBe("vertical");
  expect(swipeAxis(100, 15)).toBe("horizontal");
});
it("invalid dimensions fail closed", () => {
  expect(notificationSwipeAction(100, 0)).toBeNull();
  expect(notificationSwipeAction(NaN, 300)).toBeNull();
});