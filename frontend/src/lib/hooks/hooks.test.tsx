import { onlineManager } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoScroll } from "./useAutoScroll";
import { useDebouncedValue } from "./useDebouncedValue";
import { useDisclosure } from "./useDisclosure";
import { useInView } from "./useInView";
import { useMediaQuery } from "./useMediaQuery";
import { useOfflineSince, useOnlineStatus } from "./useOnlineStatus";
import { useResizablePanel } from "./useResizablePanel";

afterEach(() => {
  vi.useRealTimers();
});

describe("useDebouncedValue", () => {
  it("holds the old value until the new one has been still for the delay", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useDebouncedValue(value, 250), {
      initialProps: { value: "c" },
    });
    rerender({ value: "cs" });
    rerender({ value: "cs1" });
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(result.current).toBe("c");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe("cs1");
  });

  it("restarts the wait on every change", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useDebouncedValue(value, 100), {
      initialProps: { value: 1 },
    });
    rerender({ value: 2 });
    act(() => {
      vi.advanceTimersByTime(80);
    });
    rerender({ value: 3 });
    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(result.current).toBe(1);
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(result.current).toBe(3);
  });
});

describe("useDisclosure", () => {
  it("opens, closes and toggles, with handlers that keep their identity", () => {
    const { result } = renderHook(() => useDisclosure());
    const { onOpen, onToggle } = result.current;
    expect(result.current.open).toBe(false);
    act(() => onOpen());
    expect(result.current.open).toBe(true);
    act(() => onToggle());
    expect(result.current.open).toBe(false);
    expect(result.current.onOpen).toBe(onOpen);
    expect(result.current.onToggle).toBe(onToggle);
  });
});

describe("useMediaQuery", () => {
  it("reports the query and follows its change events", () => {
    let matches = false;
    const listeners = new Set<EventListener>();
    vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
      get matches() {
        return matches;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: EventListener) => void listeners.add(listener),
      removeEventListener: (_type: string, listener: EventListener) => void listeners.delete(listener),
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }));
    const { result, unmount } = renderHook(() => useMediaQuery("(max-width: 767px)"));
    expect(result.current).toBe(false);
    matches = true;
    act(() => listeners.forEach((listener) => listener(new Event("change"))));
    expect(result.current).toBe(true);
    unmount();
    expect(listeners.size).toBe(0);
  });
});

describe("useOnlineStatus", () => {
  afterEach(() => {
    act(() => onlineManager.setOnline(true));
  });

  it("follows the browser’s online and offline events", () => {
    const { result } = renderHook(() => useOnlineStatus());
    expect(result.current).toBe(true);
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(result.current).toBe(false);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(result.current).toBe(true);
  });

  it("notes when the connection went at the change itself, even with nothing on screen, and forgets it once back", () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 19, 15, 22) });
    act(() => onlineManager.setOnline(false));
    vi.setSystemTime(new Date(2026, 10, 19, 15, 40));
    const { result } = renderHook(() => useOfflineSince());
    expect(result.current).toEqual(new Date(2026, 10, 19, 15, 22));
    act(() => onlineManager.setOnline(true));
    expect(result.current).toBeNull();
  });

  it("reads the query client’s signal, so it says offline exactly while requests are paused (G-26)", () => {
    const { result } = renderHook(() => useOnlineStatus());
    act(() => onlineManager.setOnline(false));
    expect(result.current).toBe(false);
    act(() => onlineManager.setOnline(true));
    expect(result.current).toBe(true);
  });
});

describe("useInView", () => {
  function Watched({ once }: { once?: boolean }) {
    const { ref, inView } = useInView<HTMLDivElement>({ once, rootMargin: "200px 0px" });
    return <div ref={ref}>{inView ? "in view" : "out of view"}</div>;
  }

  it("counts everything as in view where IntersectionObserver does not exist", () => {
    render(<Watched />);
    expect(screen.getByText("in view")).toBeInTheDocument();
  });

  it("follows the observer, and with once stops watching after the first sighting", () => {
    let report: (visible: boolean) => void = () => undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const options: IntersectionObserverInit[] = [];
    // Only the members the hook uses; jsdom has no IntersectionObserver of its own.
    class FakeObserver {
      constructor(callback: (entries: Pick<IntersectionObserverEntry, "isIntersecting">[]) => void, init: IntersectionObserverInit) {
        options.push(init);
        report = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe = observe;
      disconnect = disconnect;
    }
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, writable: true, value: FakeObserver });
    try {
      render(<Watched once />);
      expect(screen.getByText("out of view")).toBeInTheDocument();
      expect(options[0]?.rootMargin).toBe("200px 0px");
      act(() => report(true));
      expect(screen.getByText("in view")).toBeInTheDocument();
      expect(disconnect).toHaveBeenCalled();
      expect(observe).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(globalThis, "IntersectionObserver");
    }
  });
});

describe("useAutoScroll", () => {
  function setGeometry(element: HTMLElement, { scrollHeight, clientHeight }: { scrollHeight: number; clientHeight: number }) {
    Object.defineProperty(element, "scrollHeight", { configurable: true, value: scrollHeight });
    Object.defineProperty(element, "clientHeight", { configurable: true, value: clientHeight });
  }

  function Conversation({ messages }: { messages: number }) {
    const { ref, atBottom } = useAutoScroll<HTMLDivElement>(messages);
    return (
      <div ref={ref} data-testid="list" data-at-bottom={atBottom}>
        {messages}
      </div>
    );
  }

  it("follows new content while the reader is at the end, and leaves them alone once they scroll up", () => {
    const scrollTo = vi.fn();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTo");
    Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, writable: true, value: scrollTo });
    try {
      const { rerender } = render(<Conversation messages={1} />);
      const list = screen.getByTestId("list");
      setGeometry(list, { scrollHeight: 1000, clientHeight: 400 });
      const scrollReaderTo = (top: number) => {
        Object.defineProperty(list, "scrollTop", { configurable: true, writable: true, value: top });
        fireEvent.scroll(list);
      };

      rerender(<Conversation messages={2} />);
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 1000, behavior: "auto" });

      scrollTo.mockClear();
      scrollReaderTo(100);
      expect(list).toHaveAttribute("data-at-bottom", "false");
      rerender(<Conversation messages={3} />);
      expect(scrollTo).not.toHaveBeenCalled();

      scrollReaderTo(580);
      expect(list).toHaveAttribute("data-at-bottom", "true");
      rerender(<Conversation messages={4} />);
      expect(scrollTo).toHaveBeenCalledTimes(1);
    } finally {
      if (original) Object.defineProperty(Element.prototype, "scrollTo", original);
      else Reflect.deleteProperty(Element.prototype, "scrollTo");
    }
  });
});

describe("useResizablePanel", () => {
  function Panel({ onCommit, edge }: { onCommit?: (size: number) => void; edge?: "start" | "end" }) {
    const { size, setSize, handleProps } = useResizablePanel({ initial: 344, min: 280, max: 480, edge, onCommit });
    return (
      <div style={{ width: size }} data-testid="panel">
        <div aria-label="Resize panel" {...handleProps} />
        <button type="button" onClick={() => setSize(9999)}>
          Widest
        </button>
        <button type="button" onClick={() => setSize(-1)}>
          Narrowest
        </button>
      </div>
    );
  }

  it("is a separator with its range and value, moved by the arrow keys and clamped", () => {
    const onCommit = vi.fn();
    render(<Panel onCommit={onCommit} />);
    const handle = screen.getByRole("separator", { name: "Resize panel" });
    expect(handle).toHaveAttribute("aria-valuenow", "344");
    expect(handle).toHaveAttribute("aria-valuemin", "280");
    expect(handle).toHaveAttribute("aria-valuemax", "480");

    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle).toHaveAttribute("aria-valuenow", "360");
    expect(onCommit).toHaveBeenLastCalledWith(360);
    fireEvent.keyDown(handle, { key: "End" });
    expect(handle).toHaveAttribute("aria-valuenow", "480");
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle).toHaveAttribute("aria-valuenow", "480");
    fireEvent.keyDown(handle, { key: "Home" });
    expect(handle).toHaveAttribute("aria-valuenow", "280");
  });

  it("keeps a size set from code between min and max", () => {
    render(<Panel />);
    const handle = screen.getByRole("separator");
    fireEvent.click(screen.getByRole("button", { name: "Widest" }));
    expect(handle).toHaveAttribute("aria-valuenow", "480");
    fireEvent.click(screen.getByRole("button", { name: "Narrowest" }));
    expect(handle).toHaveAttribute("aria-valuenow", "280");
  });

  describe("dragged", () => {
    // jsdom has no PointerEvent; a MouseEvent with a pointer id is all the hook reads.
    class FakePointerEvent extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
      }
    }

    beforeEach(() => {
      Object.defineProperty(globalThis, "PointerEvent", { configurable: true, writable: true, value: FakePointerEvent });
    });
    afterEach(() => {
      Reflect.deleteProperty(globalThis, "PointerEvent");
    });

    function renderDraggable(edge?: "start" | "end") {
      const onCommit = vi.fn();
      render(<Panel edge={edge} onCommit={onCommit} />);
      const handle = screen.getByRole("separator");
      handle.setPointerCapture = vi.fn();
      handle.releasePointerCapture = vi.fn();
      return { handle, onCommit };
    }

    it("follows the pointer, mirrored for a handle on the panel’s start edge", () => {
      const { handle, onCommit } = renderDraggable("start");
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 });
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 460 });
      expect(handle).toHaveAttribute("aria-valuenow", "384");
      fireEvent.pointerUp(handle, { pointerId: 1, clientX: 400 });
      expect(handle).toHaveAttribute("aria-valuenow", "444");
      expect(onCommit).toHaveBeenCalledWith(444);
    });

    it("stops at max and at min however far the pointer goes, and saves the stopped size", () => {
      const { handle, onCommit } = renderDraggable();
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 300 });
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900 });
      expect(handle).toHaveAttribute("aria-valuenow", "480");
      fireEvent.pointerUp(handle, { pointerId: 1, clientX: 900 });
      expect(onCommit).toHaveBeenLastCalledWith(480);

      fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 300 });
      fireEvent.pointerMove(handle, { pointerId: 2, clientX: -400 });
      expect(handle).toHaveAttribute("aria-valuenow", "280");
      fireEvent.pointerUp(handle, { pointerId: 2, clientX: -400 });
      expect(onCommit).toHaveBeenLastCalledWith(280);
    });

    it.each(["pointerCancel", "lostPointerCapture"] as const)("goes back to where it began after a %s, and saves nothing", (ending) => {
      const { handle, onCommit } = renderDraggable();
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 300 });
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 360 });
      expect(handle).toHaveAttribute("aria-valuenow", "404");
      fireEvent[ending](handle, { pointerId: 1 });
      expect(handle).toHaveAttribute("aria-valuenow", "344");
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 420 });
      expect(handle).toHaveAttribute("aria-valuenow", "344");
      expect(onCommit).not.toHaveBeenCalled();
    });

    it("ignores the lost capture that follows a finished drag", () => {
      const { handle, onCommit } = renderDraggable();
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 300 });
      fireEvent.pointerUp(handle, { pointerId: 1, clientX: 340 });
      fireEvent.lostPointerCapture(handle, { pointerId: 1 });
      expect(handle).toHaveAttribute("aria-valuenow", "384");
      expect(onCommit).toHaveBeenCalledTimes(1);
    });
  });
});
