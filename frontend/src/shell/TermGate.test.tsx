import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, StrictMode, useEffect, useSyncExternalStore } from "react";
import { createMemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ApiProvider } from "@/api/ApiProvider";
import { ApiError } from "@/api/errors";
import {
  resolveSelectedTerm,
  type Term,
  type TermList,
  termsQueryKey,
  useSelectedTerm,
  useSelectTerm,
  useTerms,
} from "@/api/hooks/terms";
import { createQueryClient } from "@/api/queryClient";
import { App } from "@/app/App";
import { createAppRoutes, routerFutureFlags } from "@/app/router";
import { pageLoaders } from "@/app/pages";
import { AuthContextProvider } from "@/auth/AuthContext";
import type { AuthContextValue } from "@/auth/types";
import { DEMO_TOKEN } from "@/demo/demoSession";
import { notify } from "@/lib/notify";
import { TermGate } from "./TermGate";
import { TermSwitcher } from "./TermSwitcher";
import { type TermGateState, useTermGate } from "./useTermGate";
import { useTermSwitch } from "./useTermSwitch";

vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@vercel/speed-insights/react", () => ({ SpeedInsights: () => null }));
vi.mock("@/api/hooks/terms", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/hooks/terms")>();
  return { ...actual, useTerms: vi.fn(), useSelectedTerm: vi.fn(), useSelectTerm: vi.fn() };
});

const WINTER: Term = { code: "1271", label: "Winter 2027", isDefault: true };
const SPRING: Term = { code: "1275", label: "Spring 2027", isDefault: false };
const FALL: Term = { code: "1279", label: "Fall 2027", isDefault: false };

// The demo backend's token, so the shell's own requests (the rail's counts) are answered.
const SESSION: AuthContextValue = {
  status: "signedIn",
  user: { id: "user-a", email: "a@uwaterloo.ca", name: "Ada Lovelace", avatarUrl: null },
  getToken: () => Promise.resolve(DEMO_TOKEN),
  signOut: () => Promise.resolve(),
};

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/**
 * Stands in for the data layer: the active terms and the account's term on the server, and the
 * term stored in this browser. The fake hooks below behave like WP-02's: a save writes the
 * server's new term list into the cache first, then stores the choice.
 */
class FakeTerms {
  terms: Term[] = [WINTER, SPRING];
  serverTermCode = WINTER.code;
  storedCode: string | null = null;
  /** Whether a save updates the cached list. The WP-00 stub does not; WP-02's hook does. */
  saveUpdatesList = true;
  /** Wait before storing the choice, so a render sees the list and the stored term disagree. */
  storeAfterTick = false;
  readonly getTerms = vi.fn((): Promise<TermList> => Promise.resolve(this.list()));
  readonly postSelect = vi.fn<(code: string) => Promise<void>>(() => Promise.resolve());
  private readonly listeners = new Set<() => void>();

  list(): TermList {
    return { terms: this.terms, currentTermCode: this.serverTermCode };
  }

  store(code: string) {
    this.storedCode = code;
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

/** The backend of the running test, for seeding the cache. */
let fake = new FakeTerms();

/**
 * Points the mocked term hooks at a new backend. The hooks close over it, so work still in flight
 * from an earlier test can never reach this one.
 */
function setUpFake(configure: (backend: FakeTerms) => void = () => undefined): FakeTerms {
  const backend = new FakeTerms();
  configure(backend);
  fake = backend;

  function useFakeTerms() {
    return useQuery<TermList, ApiError>({ queryKey: termsQueryKey, queryFn: () => backend.getTerms(), staleTime: Infinity });
  }

  function useFakeSelectedTerm() {
    const { data } = useFakeTerms();
    const storedCode = useSyncExternalStore(backend.subscribe, () => backend.storedCode);
    return data === undefined ? null : resolveSelectedTerm(data, storedCode);
  }

  function useFakeSelectTerm() {
    const queryClient = useQueryClient();
    return useMutation<Term, ApiError, string>({
      mutationFn: async (code) => {
        await backend.postSelect(code);
        const term = backend.terms.find((candidate) => candidate.code === code);
        if (term === undefined) throw new ApiError({ kind: "validation", status: 400 });
        backend.serverTermCode = code;
        if (backend.saveUpdatesList) queryClient.setQueryData(termsQueryKey, backend.list());
        return term;
      },
      onSuccess: async (term) => {
        if (backend.storeAfterTick) await new Promise((resolve) => setTimeout(resolve, 0));
        backend.store(term.code);
      },
      // Silent, like WP-02's hook: the query client toasts no failure, and the caller words its own.
      meta: { silent: true },
    });
  }

  vi.mocked(useTerms).mockImplementation(useFakeTerms);
  vi.mocked(useSelectedTerm).mockImplementation(useFakeSelectedTerm);
  vi.mocked(useSelectTerm).mockImplementation(useFakeSelectTerm);
  return backend;
}

function testQueryClient(): QueryClient {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  return client;
}

/** Every term the page saw, one entry per render. */
let pageRenders: (Term | null)[] = [];
/** How often the page mounted. The gate unmounts it whenever it holds pages back. */
let pageMounts = 0;
/** Every state the gate returned, one entry per render. */
let gateStatuses: TermGateState["status"][] = [];

function Page() {
  const term = useSelectedTerm();
  pageRenders.push(term);
  useEffect(() => {
    pageMounts += 1;
  }, []);
  return <p>Page for {term?.label ?? "no term"}</p>;
}

/** Wired like AppShell: one gate state feeds both the outlet and the switcher. */
function ShellLike({ children }: { children: ReactNode }) {
  const gate = useTermGate();
  gateStatuses.push(gate.status);
  return (
    <>
      {gate.status === "ready" && <TermSwitcher terms={gate.terms} selected={gate.term} />}
      <TermGate gate={gate}>{children}</TermGate>
    </>
  );
}

interface RenderGateOptions {
  /** Under React's StrictMode, which runs every effect twice on mount. */
  strict?: boolean;
  /** The term list is already in the cache when the gate mounts, as when the shell mounts again. */
  cached?: boolean;
}

function renderGate({ strict = false, cached = false }: RenderGateOptions = {}) {
  pageRenders = [];
  pageMounts = 0;
  gateStatuses = [];
  const queryClient = testQueryClient();
  if (cached) queryClient.setQueryData(termsQueryKey, fake.list());
  const tree = (session: AuthContextValue = SESSION) => {
    const app = (
      <AuthContextProvider value={session}>
        <ApiProvider queryClient={queryClient}>
          <ShellLike>
            <Page />
          </ShellLike>
        </ApiProvider>
      </AuthContextProvider>
    );
    return strict ? <StrictMode>{app}</StrictMode> : app;
  };
  const view = render(tree());
  return {
    /** Renders the same mounted tree again, optionally for another signed-in account. */
    renderAgain: (session?: AuthContextValue) => view.rerender(tree(session)),
    /** Unmounts the gate and mounts a new one on the same query cache. */
    mountAgain: () => {
      view.unmount();
      render(tree());
    },
  };
}

const pageFor = (term: Term) => screen.findByText(`Page for ${term.label}`);
/** The term block's button, which opens the terms as a menu of radio rows. */
const termButton = () => screen.getByRole("button", { name: /^Term/ });
/** The same, once the menu's code is in: it loads only when there is a term to choose. */
const findTermButton = () => screen.findByRole("button", { name: /^Term/ });

/** Opens the term menu and chooses `term`, as a student would. */
async function chooseTerm(user: ReturnType<typeof userEvent.setup>, term: Term) {
  await user.click(await findTermButton());
  await user.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${term.label}`) }));
}

describe("TermGate: resolving the term (G-12, BUG-01)", () => {
  it("uses the stored term when it is active, and saves it to the account once because the account has another", async () => {
    const backend = setUpFake((b) => {
      b.storedCode = SPRING.code;
    });
    const info = vi.spyOn(notify, "info");
    renderGate();

    expect(await pageFor(SPRING)).toBeVisible();
    expect(backend.postSelect.mock.calls).toEqual([[SPRING.code]]);
    expect(info).toHaveBeenCalledExactlyOnceWith("Your term was set to Spring 2027");
  });

  it("uses the account’s term when nothing is stored, and saves nothing", async () => {
    const backend = setUpFake();
    const info = vi.spyOn(notify, "info");
    renderGate();

    expect(await pageFor(WINTER)).toBeVisible();
    expect(backend.postSelect).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it("ignores a stored term that is no longer active and uses the account’s term, saving nothing", async () => {
    const backend = setUpFake((b) => {
      b.storedCode = "1261";
    });
    renderGate();

    expect(await pageFor(WINTER)).toBeVisible();
    expect(backend.postSelect).not.toHaveBeenCalled();
  });

  it("falls back to the default term when the account’s term is not active, saves it once and says so", async () => {
    const backend = setUpFake((b) => {
      b.terms = [SPRING, WINTER];
      b.serverTermCode = "1265";
    });
    const info = vi.spyOn(notify, "info");
    renderGate();

    expect(await pageFor(WINTER)).toBeVisible();
    expect(backend.postSelect.mock.calls).toEqual([[WINTER.code]]);
    expect(info).toHaveBeenCalledExactlyOnceWith("Your term was set to Winter 2027");
  });

  it("falls back to the first term when none is marked default, and saves it once", async () => {
    const backend = setUpFake((b) => {
      b.terms = [SPRING, FALL];
      b.serverTermCode = "1265";
    });
    renderGate();

    expect(await pageFor(SPRING)).toBeVisible();
    expect(backend.postSelect.mock.calls).toEqual([[SPRING.code]]);
  });

  it("says so when no term is active, and never renders the page or saves anything", async () => {
    const backend = setUpFake((b) => {
      b.terms = [];
    });
    renderGate();

    expect(await screen.findByRole("heading", { name: "No term is open for planning." })).toBeVisible();
    expect(screen.queryByText(/^Page for/)).not.toBeInTheDocument();
    expect(backend.postSelect).not.toHaveBeenCalled();
  });
});

describe("TermGate: holding pages back (G-13)", () => {
  it("shows progress, not the page, while the terms load", () => {
    setUpFake((b) => {
      b.getTerms.mockReturnValue(new Promise<TermList>(() => undefined));
    });
    renderGate();

    expect(screen.getByRole("status")).toHaveTextContent("Loading terms…");
    expect(pageRenders).toEqual([]);
  });

  it("keeps the page back until the save has finished, so it never renders with an unresolved or unsaved term", async () => {
    const save = deferred<void>();
    setUpFake((b) => {
      b.storedCode = SPRING.code;
      b.postSelect.mockReturnValue(save.promise);
    });
    renderGate();

    expect(await screen.findByText("Setting your term to Spring 2027…")).toBeInTheDocument();
    expect(pageRenders).toEqual([]);

    save.resolve();

    expect(await pageFor(SPRING)).toBeVisible();
    expect(pageRenders.length).toBeGreaterThan(0);
    expect(pageRenders.every((term) => term?.code === SPRING.code)).toBe(true);
  });

  it("shows the error with Retry instead of the page when the terms cannot be loaded, and loads them on Retry", async () => {
    const retried = deferred<TermList>();
    const backend = setUpFake((b) => {
      b.getTerms
        .mockRejectedValueOnce(new ApiError({ kind: "network", serverMessage: "ECONNRESET" }))
        .mockReturnValueOnce(retried.promise);
    });
    const user = userEvent.setup();
    renderGate();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Can’t reach the server. Check your connection and try again.");
    expect(alert).not.toHaveTextContent("ECONNRESET");
    expect(pageRenders).toEqual([]);

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    // While the retry is in flight, progress replaces the error and its Retry button.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading terms…");
    expect(pageRenders).toEqual([]);

    retried.resolve(backend.list());

    expect(await pageFor(WINTER)).toBeVisible();
    expect(backend.getTerms).toHaveBeenCalledTimes(2);
  });
});

describe("TermGate: the save (BUG-68)", () => {
  it("decides again for another account that signs in on the same shell, and saves its term once", async () => {
    const backend = setUpFake();
    const { renderAgain } = renderGate();
    expect(await pageFor(WINTER)).toBeVisible();
    expect(backend.postSelect).not.toHaveBeenCalled();

    // The next account has Spring stored in this browser, while its account on the server has Winter.
    backend.storedCode = SPRING.code;
    renderAgain({ ...SESSION, user: { id: "user-b", email: "b@uwaterloo.ca", name: null, avatarUrl: null } });

    expect(await pageFor(SPRING)).toBeVisible();
    expect(backend.postSelect.mock.calls).toEqual([[SPRING.code]]);
  });

  it("sends exactly one save when StrictMode runs the mount effect twice with the terms already cached", async () => {
    // A data layer that leaves the account's term stale in the cache keeps the mismatch visible
    // after the save, so only the gate's own guard stops a second one.
    const backend = setUpFake((b) => {
      b.storedCode = SPRING.code;
      b.saveUpdatesList = false;
    });
    const { renderAgain } = renderGate({ strict: true, cached: true });

    expect(await pageFor(SPRING)).toBeVisible();
    renderAgain();
    expect(await pageFor(SPRING)).toBeVisible();
    expect(backend.postSelect).toHaveBeenCalledTimes(1);
  });

  it("does not save again when the shell mounts again after the account took the term", async () => {
    const backend = setUpFake((b) => {
      b.storedCode = SPRING.code;
    });
    const { mountAgain } = renderGate();
    expect(await pageFor(SPRING)).toBeVisible();

    mountAgain();

    expect(await pageFor(SPRING)).toBeVisible();
    expect(backend.postSelect).toHaveBeenCalledTimes(1);
  });

  it("does not retry a failed save: the page gets the resolved term and the user is warned", async () => {
    const backend = setUpFake((b) => {
      b.storedCode = SPRING.code;
      b.postSelect.mockRejectedValue(new ApiError({ kind: "network" }));
    });
    const info = vi.spyOn(notify, "info");
    const warning = vi.spyOn(notify, "warning");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    renderGate();

    expect(await pageFor(SPRING)).toBeVisible();
    expect(backend.postSelect).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      "Couldn’t save Spring 2027 to your account. The AI advisor may answer for a different term.",
    );
    expect(info).not.toHaveBeenCalled();
  });

  it("does not answer a term switch made from the switcher with a save, or a hold, of its own", async () => {
    // Stored and account terms agree, so startup saves nothing. During the switch the cached list
    // already names Spring while Winter is still stored: a gate that re-checked on every change
    // would see a mismatch there, save Winter back, or hold the page with "Setting your term to
    // Winter 2027…", unmounting it and hiding the switcher.
    const backend = setUpFake((b) => {
      b.storedCode = WINTER.code;
      b.storeAfterTick = true;
    });
    const user = userEvent.setup();
    renderGate();
    expect(await pageFor(WINTER)).toBeVisible();

    await chooseTerm(user, SPRING);

    expect(await pageFor(SPRING)).toBeVisible();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(backend.postSelect.mock.calls).toEqual([[SPRING.code]]);
    expect(screen.getByText("Page for Spring 2027")).toBeVisible();
    expect(gateStatuses).not.toContain("saving");
    expect(pageMounts).toBe(1);
  });
});

describe("TermGate: a rollback to the old app (CUTOVER.md)", () => {
  const oldAppTerm = () => JSON.parse(window.localStorage.getItem("coursematch-term") ?? "null") as unknown;

  it("keeps the old app’s term key on the term in use, in the old app’s shape, through a switch", async () => {
    setUpFake((b) => {
      b.storedCode = WINTER.code;
    });
    const user = userEvent.setup();
    renderGate();
    expect(await pageFor(WINTER)).toBeVisible();
    expect(oldAppTerm()).toEqual({ state: { selectedTerm: WINTER.code }, version: 0 });

    await chooseTerm(user, SPRING);

    expect(await pageFor(SPRING)).toBeVisible();
    expect(oldAppTerm()).toEqual({ state: { selectedTerm: SPRING.code }, version: 0 });
  });

  it("writes the term resolved for an account with nothing stored in this browser", async () => {
    setUpFake();
    renderGate();
    expect(await pageFor(WINTER)).toBeVisible();
    expect(oldAppTerm()).toEqual({ state: { selectedTerm: WINTER.code }, version: 0 });
  });

  it("writes nothing while no term is open", async () => {
    setUpFake((b) => {
      b.terms = [];
    });
    renderGate();
    expect(await screen.findByRole("heading", { name: "No term is open for planning." })).toBeVisible();
    expect(oldAppTerm()).toBeNull();
  });
});

describe("TermSwitcher (SH-09, G-14)", () => {
  it("shows the active term by its label, offers every open term with the default marked, and no term code anywhere", async () => {
    setUpFake();
    const user = userEvent.setup();
    renderGate();
    await pageFor(WINTER);

    expect(await findTermButton()).toHaveTextContent("Winter 2027");
    await user.click(termButton());

    const rows = await screen.findAllByRole("menuitemradio");
    expect(rows.map((row) => row.textContent)).toEqual(["Winter 2027 Default", "Spring 2027"]);
    expect(rows.map((row) => row.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(screen.getByRole("menu")).toHaveTextContent("Each term keeps its own schedules and its own 5 watchlist slots.");
    expect(document.body.textContent).not.toMatch(/12[67]\d/);
  });

  it("prints the term, with no button, when only one term is open", async () => {
    setUpFake((b) => {
      b.terms = [WINTER];
    });
    renderGate();
    await pageFor(WINTER);

    expect(screen.queryByRole("button", { name: /^Term/ })).not.toBeInTheDocument();
    expect(screen.getByText("Winter 2027")).toBeVisible();
    expect(screen.getByText("The only term posted")).toBeVisible();
  });

  it("shows the chosen term as pending until the server accepts it, then the pages follow", async () => {
    const save = deferred<void>();
    setUpFake((b) => {
      b.postSelect.mockReturnValue(save.promise);
    });
    const user = userEvent.setup();
    renderGate();
    await pageFor(WINTER);

    await chooseTerm(user, SPRING);

    expect(termButton()).toBeDisabled();
    expect(termButton()).toHaveTextContent("Spring 2027");
    expect(screen.getByText("Page for Winter 2027")).toBeVisible();

    save.resolve();

    expect(await pageFor(SPRING)).toBeVisible();
    await waitFor(() => expect(termButton()).toBeEnabled());
    expect(termButton()).toHaveTextContent("Spring 2027");
  });

  it("keeps the current term and says why when the switch fails", async () => {
    setUpFake((b) => {
      b.postSelect.mockRejectedValue(new ApiError({ kind: "network" }));
    });
    const error = vi.spyOn(notify, "error");
    const user = userEvent.setup();
    renderGate();
    await pageFor(WINTER);

    await chooseTerm(user, SPRING);

    await waitFor(() => expect(termButton()).toBeEnabled());
    expect(termButton()).toHaveTextContent("Winter 2027");
    expect(error).toHaveBeenCalledExactlyOnceWith(
      "Couldn’t switch to Spring 2027. Can’t reach the server. Check your connection and try again.",
    );
    expect(screen.getByText("Page for Winter 2027")).toBeVisible();
  });

  it("moves between the terms with the arrow keys without switching, and switches once on Enter", async () => {
    const backend = setUpFake();
    const user = userEvent.setup();
    renderGate();
    await pageFor(WINTER);

    (await findTermButton()).focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: /^Spring 2027/ })).toHaveFocus();
    expect(backend.postSelect).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");

    expect(await pageFor(SPRING)).toBeVisible();
    expect(backend.postSelect.mock.calls).toEqual([[SPRING.code]]);
  });

  it("sends nothing when asked to switch to the term already chosen, or to one that is not open", async () => {
    const backend = setUpFake();
    const { result } = renderHook(() => useTermSwitch(WINTER, [WINTER, SPRING]), {
      wrapper: ({ children }) => <ApiProvider queryClient={testQueryClient()}>{children}</ApiProvider>,
    });

    act(() => result.current.switchTo(WINTER.code));
    act(() => result.current.switchTo("1261"));

    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(backend.postSelect).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ value: WINTER.code, isPending: false });
  });
});

describe("TermGate inside the app shell (map 5.8 step 4)", () => {
  function renderShell(route = "/app/watchlist") {
    const router = createMemoryRouter(
      createAppRoutes({ ...pageLoaders, watchlist: () => Promise.resolve({ Component: Page }) }),
      { initialEntries: [route], future: routerFutureFlags },
    );
    const AuthProvider = ({ children }: { children: ReactNode }) => (
      <AuthContextProvider value={SESSION}>{children}</AuthContextProvider>
    );
    pageRenders = [];
    return render(<App AuthProvider={AuthProvider} router={router} queryClient={testQueryClient()} />);
  }

  /** The rail's term block: the part of the rail between the brand row and the destinations that reads "Term". */
  function railTerm(): HTMLElement {
    const block = within(screen.getByRole("complementary", { name: "Sidebar" })).getByText("Term").parentElement;
    if (block === null) throw new Error("The rail has no term block");
    return block;
  }

  it("draws the shell at once and holds only the outlet while the terms load", async () => {
    setUpFake((b) => {
      b.getTerms.mockReturnValue(new Promise<TermList>(() => undefined));
    });
    renderShell();

    expect(within(await screen.findByRole("complementary", { name: "Sidebar" })).getByRole("navigation", { name: "Main" })).toBeVisible();
    expect(within(screen.getByRole("main")).getByText("Loading terms…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Term/ })).not.toBeInTheDocument();
    expect(pageRenders).toEqual([]);
  });

  it("shows the terms error inside the shell, with the navigation still usable", async () => {
    setUpFake((b) => {
      b.getTerms.mockRejectedValue(new ApiError({ kind: "server", status: 500 }));
    });
    const user = userEvent.setup();
    renderShell();

    const alert = await within(await screen.findByRole("main")).findByRole("alert");
    expect(alert).toHaveTextContent("Something went wrong on our side. Please try again.");
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeVisible();

    // The rail's term block says the term is missing; the page area says why.
    expect(within(railTerm()).getByText("Not loaded")).toBeVisible();

    await user.click(within(screen.getByRole("complementary", { name: "Sidebar" })).getByRole("link", { name: "Settings" }));
    await waitFor(() => expect(document.title).toBe("Settings · GoodbyeQuest"));
    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("says in the rail that no term is open, while the page area explains", async () => {
    setUpFake((b) => {
      b.terms = [];
    });
    renderShell();

    expect(await screen.findByRole("heading", { name: "No term is open for planning." })).toBeVisible();
    expect(within(railTerm()).getByText("None open")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Term/ })).not.toBeInTheDocument();
  });

  it("prints the term being saved in the rail, with no menu, until the save has finished", async () => {
    const save = deferred<void>();
    setUpFake((b) => {
      b.storedCode = SPRING.code;
      b.postSelect.mockReturnValue(save.promise);
    });
    renderShell();

    expect(await screen.findByText("Setting your term to Spring 2027…")).toBeInTheDocument();
    expect(within(railTerm()).getByText("Spring 2027")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Term/ })).not.toBeInTheDocument();

    save.resolve();

    expect(await pageFor(SPRING)).toBeVisible();
    expect(await findTermButton()).toHaveTextContent("Spring 2027");
  });

  it("gives the page the resolved term, and the rail and the phone header the term, once the terms are in", async () => {
    setUpFake();
    renderShell();

    expect(await pageFor(WINTER)).toBeVisible();
    expect(await findTermButton()).toHaveTextContent("Winter 2027");
    expect(screen.getByRole("banner")).toHaveTextContent("Winter 2027");
  });
});
