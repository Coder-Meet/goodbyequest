import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { mergeRefs } from "./mergeRefs";

describe("mergeRefs", () => {
  it("hands the element to object refs and callback refs, and skips missing ones", () => {
    const object = createRef<HTMLDivElement>();
    const callback = vi.fn();
    const element = document.createElement("div");
    mergeRefs(object, callback, undefined)(element);
    expect(object.current).toBe(element);
    expect(callback).toHaveBeenCalledWith(element);
  });
});
