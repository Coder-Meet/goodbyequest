import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setStoreUser } from "@/stores/createUserStore";
import { scheduleUiStore } from "../stores/scheduleUiStore";
import { useScheduleView } from "./useScheduleView";

afterEach(() => {
  setStoreUser(null);
  localStorage.clear();
});

describe("useScheduleView (SC-48)", () => {
  it("keeps a phone’s day default out of the schedule’s memory, so a desktop still opens on the week", () => {
    setStoreUser("user_a");
    const phone = renderHook(() => useScheduleView(412, null, true));
    expect(phone.result.current.settings.mode).toBe("day");
    act(() => phone.result.current.change({ fit: false }));
    expect(phone.result.current.settings).toMatchObject({ mode: "day", fit: false });
    expect(scheduleUiStore.getState().views["412"]?.mode).toBeNull();

    const desktop = renderHook(() => useScheduleView(412, null, false));
    expect(desktop.result.current.settings).toMatchObject({ mode: "week", fit: false });
  });

  it("remembers a view the student picked on every device", () => {
    setStoreUser("user_a");
    const phone = renderHook(() => useScheduleView(412, null, true));
    act(() => phone.result.current.change({ mode: "month" }));
    expect(renderHook(() => useScheduleView(412, null, false)).result.current.settings.mode).toBe("month");
  });
});
