import React from "react";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RatingStars } from "../RatingStars";

const states = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("[data-index]")).map((star) => star.getAttribute("data-state"));

describe("RatingStars", () => {
  it("shows whole and half stars for the value on the first render", () => {
    const { container } = render(<RatingStars value={2.5} isHalf />);
    expect(states(container)).toEqual(["full", "full", "half", "empty", "empty"]);
  });

  it("follows a new value without remounting", () => {
    const { container, rerender } = render(<RatingStars value={5} isHalf onChange={vi.fn()} />);
    const first = container.querySelector("[data-index='0']");
    rerender(<RatingStars value={1} isHalf onChange={vi.fn()} />);
    expect(container.querySelector("[data-index='0']")).toBe(first);
    expect(states(container)).toEqual(["full", "empty", "empty", "empty", "empty"]);
  });

  it("picks a half or whole star from where the star is clicked", () => {
    const onChange = vi.fn();
    const { container } = render(<RatingStars value={0} isHalf onChange={onChange} />);
    const third = container.querySelector<HTMLElement>("[data-index='2']")!;
    fireEvent.click(third, { clientX: 0 });
    fireEvent.click(third, { clientX: 10 });
    expect(onChange.mock.calls).toEqual([[2.5], [3]]);
  });

  it("previews the hovered rating and returns to the value on leave", () => {
    const { container } = render(<RatingStars value={1} onChange={vi.fn()} />);
    fireEvent.mouseMove(container.querySelector("[data-index='3']")!);
    expect(states(container)).toEqual(["full", "full", "full", "full", "empty"]);
    fireEvent.mouseLeave(container.querySelector("[data-index='3']")!.parentElement!);
    expect(states(container)).toEqual(["full", "empty", "empty", "empty", "empty"]);
  });

  it("rates with number and arrow keys", () => {
    const onChange = vi.fn();
    const { container } = render(<RatingStars value={2} isHalf onChange={onChange} />);
    const group = container.querySelector<HTMLElement>("[tabindex='0']")!;
    fireEvent.keyDown(group, { key: "4" });
    fireEvent.keyDown(group, { key: "ArrowRight" });
    fireEvent.keyDown(group, { key: "ArrowLeft" });
    expect(onChange.mock.calls).toEqual([[4], [2.5], [1.5]]);
  });

  it("is read-only without onChange", () => {
    const { container } = render(<RatingStars value={3} />);
    expect(container.querySelector("[tabindex]")).toBeNull();
    fireEvent.mouseMove(container.querySelector("[data-index='4']")!);
    expect(states(container)).toEqual(["full", "full", "full", "empty", "empty"]);
  });
});
