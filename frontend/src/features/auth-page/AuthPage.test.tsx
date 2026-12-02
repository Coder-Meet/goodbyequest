import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthFlowError } from "@/auth/flow";
import { ALICE } from "@/auth/testing/fakeAuth";
import { notify } from "@/lib/notify";
import { deferred, renderSignInPage } from "./testing/renderSignInPage";

const HEADING = "Sign in with your UW email.";
const CANT_SEND = "We can’t send sign-in codes right now. Please try again later or email meet@goodbyequest.com.";

const emailField = () => screen.getByLabelText("UW email");
const codeField = () => screen.getByLabelText("6-digit code");
const button = (name: string | RegExp) => screen.getByRole("button", { name });

/**
 * The text of what `aria-describedby` points at, as a screen reader reads it. jsdom's own
 * description puts a space before the full stop after a bold address or a link.
 */
function descriptionOf(element: HTMLElement): string {
  const ids = (element.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "");
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

type Page = ReturnType<typeof renderSignInPage>;

/** Types the address and presses Continue. */
async function submitEmail({ user }: Page, email = "x9demo@uwaterloo.ca") {
  await user.type(emailField(), email);
  await user.click(button("Continue"));
}

/** Gets to the code step for `email`. */
async function reachCodeStep(page: Page, email = "x9demo@uwaterloo.ca") {
  await submitEmail(page, email);
  await screen.findByText(/^We sent a 6-digit code to/);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("what /auth shows", () => {
  it("goes straight into the app with a session, replacing the entry, to the destination when it is a page under /app/ (AU-02, AU-27)", async () => {
    const { router } = renderSignInPage({ route: "/auth?redirect=%2Fapp%2Fcourses%2FCS%2520341%3Ftab%3Dsections", status: "signedIn" });
    expect(await screen.findByRole("heading", { name: "App at /app/courses/CS%20341?tab=sections" })).toBeVisible();
    expect(router.state.historyAction).toBe("REPLACE");
    expect(screen.queryByRole("form", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it.each([
    ["no destination", "/auth"],
    ["a destination outside /app/", "/auth?redirect=%2Fauth"],
    ["another site", "/auth?redirect=https%3A%2F%2Fevil.example%2Fapp%2Fchat"],
    ["a protocol-relative URL", "/auth?redirect=%2F%2Fevil.example%2Fapp%2Fchat"],
  ])("goes to the chat with a session and %s (AU-02, AU-27)", async (_case, route) => {
    const { router } = renderSignInPage({ route, status: "signedIn" });
    expect(await screen.findByRole("heading", { name: "App at /app/chat" })).toBeVisible();
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("shows the loader while the session loads, never the form, and then follows the session (AU-03)", async () => {
    const { auth, url } = renderSignInPage({ route: "/auth?redirect=%2Fapp%2Fwatchlist", status: "loading" });
    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.queryByRole("heading", { name: HEADING })).not.toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();

    act(() => auth.signInAs(ALICE));
    expect(await screen.findByRole("heading", { name: "App at /app/watchlist" })).toBeVisible();
    expect(url()).toBe("/app/watchlist");
  });

  it("shows the form once a loading session turns out to be signed out (AU-03)", async () => {
    const { auth } = renderSignInPage({ status: "loading" });
    act(() => auth.endSession());
    expect(await screen.findByRole("heading", { level: 1, name: HEADING })).toBeVisible();
    expect(screen.getByRole("form", { name: "Sign in" })).toBeVisible();
  });

  it("has the design’s header, lede and facts line, and 'Back to home' leads to / (AU-23)", async () => {
    const { user, url } = renderSignInPage();
    expect(screen.getByRole("heading", { level: 1, name: HEADING })).toBeVisible();
    expect(screen.getByText("We email you a 6-digit code. No passwords. If you’re new, the same code creates your account.")).toBeVisible();
    expect(
      screen.getByText(
        "Free, no ads, no paid tier · 5 watchlist sections per term · a $5.00 AI budget per account · not affiliated with the University of Waterloo; you still enrol on Quest.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "GoodbyeQuest, home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main-content");

    await user.click(screen.getByRole("link", { name: "Back to home" }));
    expect(await screen.findByRole("heading", { name: "Home" })).toBeVisible();
    expect(url()).toBe("/");
  });
});

describe("the email step", () => {
  it("labels its field and keeps step 2 closed until the email checks out (AU-26)", () => {
    renderSignInPage();
    expect(emailField()).toHaveAttribute("type", "email");
    expect(emailField()).toHaveAttribute("autocomplete", "email");
    expect(emailField()).toHaveAccessibleDescription("Enter your @uwaterloo.ca address to continue.");
    expect(codeField()).toBeDisabled();
    expect(codeField()).toHaveAccessibleDescription("We send it once your email checks out.");
    expect(screen.getByRole("form", { name: "Sign in" })).toHaveAttribute("novalidate");
  });

  it("keeps Continue disabled, with its reason, while the field is empty or blank (AU-11)", async () => {
    const { user } = renderSignInPage();
    expect(button("Continue")).toBeDisabled();
    expect(button("Continue")).toHaveAccessibleDescription("Enter your @uwaterloo.ca address to continue.");
    await user.type(emailField(), "   ");
    expect(button("Continue")).toBeDisabled();
    await user.type(emailField(), "j");
    expect(button("Continue")).toBeEnabled();
    expect(emailField()).toHaveAccessibleDescription("We’ll email a code to this address.");
  });

  it.each([
    ["jordan@gmail.com", "Only @uwaterloo.ca email addresses are allowed."],
    ["x9demo@mail.uwaterloo.ca", "Only @uwaterloo.ca email addresses are allowed."],
    ["x9demo", "Please enter a valid email address."],
    ["j4..lee@uwaterloo.ca", "Please enter a valid email address."],
  ])("refuses %s with its own message, announced, and sends nothing (AU-04, AU-26, BUG-60)", async (email, message) => {
    const page = renderSignInPage();
    await submitEmail(page, email);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(emailField()).toHaveAttribute("aria-invalid", "true");
    expect(emailField()).toHaveAccessibleDescription(message);
    expect(emailField()).toHaveFocus();
    expect(page.start).not.toHaveBeenCalled();
  });

  it("shows our message, not the browser’s, when Enter submits the field (AU-06, BUG-60)", async () => {
    const { user, start } = renderSignInPage();
    await user.type(emailField(), "x9demo{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Please enter a valid email address.");
    expect(start).not.toHaveBeenCalled();
  });

  it("checks the field when it loses focus, only when it is not empty, and clears the error on the next keystroke (AU-05)", async () => {
    const { user } = renderSignInPage();
    await user.click(emailField());
    await user.tab();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.type(emailField(), "jordan@gmail.com");
    await user.tab();
    expect(screen.getByRole("alert")).toHaveTextContent("Only @uwaterloo.ca email addresses are allowed.");

    await user.type(emailField(), "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(emailField()).not.toHaveAttribute("aria-invalid");
  });

  it("sends the trimmed, lower-cased address and shows that one on the code step (AU-08)", async () => {
    const page = renderSignInPage();
    await reachCodeStep(page, "X9Demo@UWaterloo.CA");
    expect(page.start).toHaveBeenCalledExactlyOnceWith("x9demo@uwaterloo.ca");
    expect(screen.getByText(/^We sent a 6-digit code to/)).toHaveTextContent("We sent a 6-digit code to x9demo@uwaterloo.ca.");
    // The email step's summary shows the address that was sent, not the one as typed.
    expect(screen.getByText("x9demo@uwaterloo.ca", { selector: "span" })).toBeVisible();
  });

  it("stays on the email step, busy, until the flow confirms the code was sent, and says nothing was sent before that (AU-09, AU-11, AU-24)", async () => {
    const page = renderSignInPage();
    const sent = deferred<{ mode: "signin" }>();
    page.start.mockReturnValueOnce(sent.promise);
    await submitEmail(page);

    const sending = button("Sending code…");
    expect(sending).toBeDisabled();
    expect(sending).toHaveAttribute("aria-busy", "true");
    expect(emailField()).toHaveAttribute("readonly");
    expect(codeField()).toBeDisabled();
    expect(screen.queryByText(/We sent/)).not.toBeInTheDocument();
    await page.user.type(emailField(), "{Enter}");
    expect(page.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      sent.resolve({ mode: "signin" });
      await sent.promise;
    });
    expect(screen.getByText(/^We sent a 6-digit code to/)).toBeVisible();
    await waitFor(() => expect(codeField()).toHaveFocus());
  });

  it("says it can’t send codes, links the address to write to, keeps the email, and tries again on Continue (7.3, AU-24)", async () => {
    const page = renderSignInPage();
    page.start.mockRejectedValueOnce(new AuthFlowError("unknown", CANT_SEND));
    await submitEmail(page);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(`${CANT_SEND} Your address is still here when you press Continue.`);
    expect(within(alert).getByRole("link", { name: "meet@goodbyequest.com" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com");
    expect(emailField()).toHaveValue("x9demo@uwaterloo.ca");
    expect(descriptionOf(emailField())).toBe(`${CANT_SEND} Your address is still here when you press Continue.`);
    expect(screen.queryByText(/We sent/)).not.toBeInTheDocument();
    await waitFor(() => expect(emailField()).toHaveFocus());

    await page.user.click(button("Continue"));
    expect(await screen.findByText(/^We sent a 6-digit code to/)).toBeVisible();
    expect(page.start).toHaveBeenCalledTimes(2);
  });

  it("asks the student to wait when the sign-in service has not loaded yet, without breaking (AU-21)", async () => {
    const page = renderSignInPage();
    page.start.mockRejectedValueOnce(new AuthFlowError("not_ready", "Still loading, please try again in a moment."));
    await submitEmail(page);
    expect(await screen.findByRole("alert")).toHaveTextContent("Still loading, please try again in a moment.");
    expect(screen.getByRole("heading", { level: 1, name: HEADING })).toBeVisible();
    expect(button("Continue")).toBeEnabled();
  });

  it("goes into the app when the provider says this browser is signed in already and the session exists (AU-17, BUG-26)", async () => {
    const page = renderSignInPage({ route: "/auth?redirect=%2Fapp%2Fsettings" });
    page.start.mockImplementationOnce(() => {
      page.auth.signInAs(ALICE);
      return Promise.reject(new AuthFlowError("unknown", "You’re already signed in."));
    });
    await submitEmail(page);
    expect(await screen.findByRole("heading", { name: "App at /app/settings" })).toBeVisible();
  });

  it("explains and stays on the email step when the provider says signed in but there is no session (AU-17, BUG-26)", async () => {
    const page = renderSignInPage();
    page.start.mockRejectedValueOnce(new AuthFlowError("session_missing", "Your sign-in didn’t finish. Please enter your email again."));
    await submitEmail(page);
    expect(await screen.findByRole("alert")).toHaveTextContent("Your sign-in didn’t finish. Please enter your email again.");
    expect(page.url()).toBe("/auth");
    expect(emailField()).toHaveValue("x9demo@uwaterloo.ca");
  });
});

describe("the code step", () => {
  it("shows the address, the code box with its one-time-code hints, and the spam-folder line (AU-13, AU-22, AU-26)", async () => {
    const page = renderSignInPage();
    await reachCodeStep(page);
    expect(codeField()).toHaveAttribute("autocomplete", "one-time-code");
    expect(codeField()).toHaveAttribute("inputmode", "numeric");
    expect(codeField()).not.toHaveAttribute("maxlength");
    expect(descriptionOf(codeField())).toBe("We sent a 6-digit code to x9demo@uwaterloo.ca.");
    expect(screen.getByText("Waiting for a code? Please check your spam or junk folder.")).toBeVisible();
    expect(screen.getByText("x9demo@uwaterloo.ca", { selector: "span" })).toBeVisible();
    expect(screen.queryByLabelText("UW email")).not.toBeInTheDocument();
  });

  it("labels the button for a sign-in, and for a sign-up says the code creates the account (AU-10)", async () => {
    const signIn = renderSignInPage();
    await reachCodeStep(signIn);
    expect(button("Verify & sign in")).toBeVisible();
    expect(screen.queryByText(/creates one/)).not.toBeInTheDocument();
    signIn.unmount();

    const signUp = renderSignInPage();
    signUp.start.mockResolvedValueOnce({ mode: "signup" });
    await reachCodeStep(signUp, "new.student@uwaterloo.ca");
    expect(button("Verify & create account")).toBeVisible();
    expect(screen.getByText("There’s no account for this address yet, so this code creates one.")).toBeVisible();
  });

  it("keeps the button disabled, with 'Enter all 6 digits' beside it, until six digits are in (AU-11, AU-12)", async () => {
    const page = renderSignInPage();
    await reachCodeStep(page);
    await page.user.type(codeField(), "4a2b4c2!4");
    expect(codeField()).toHaveValue("42424");
    expect(button("Verify & sign in")).toBeDisabled();
    expect(button("Verify & sign in")).toHaveAccessibleDescription("Enter all 6 digits");
    await page.user.type(codeField(), "{Enter}");
    expect(page.verify).not.toHaveBeenCalled();

    await page.user.type(codeField(), "29");
    expect(codeField()).toHaveValue("424242");
    expect(button("Verify & sign in")).toBeEnabled();
    expect(screen.queryByText("Enter all 6 digits")).not.toBeInTheDocument();
  });

  it.each(["123 456", "123-456", " 123456 "])("takes a pasted %j as 123456 (AU-13, BUG-25)", async (pasted) => {
    const page = renderSignInPage();
    await reachCodeStep(page);
    await page.user.click(codeField());
    await page.user.paste(pasted);
    expect(codeField()).toHaveValue("123456");
  });

  it("signs in, says welcome back and goes to the destination, replacing the entry (AU-14, AU-27)", async () => {
    const success = vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const page = renderSignInPage({ route: "/auth?redirect=%2Fapp%2Fcourses%2FCS%2520341" });
    const checked = deferred<{ status: "complete" }>();
    page.verify.mockReturnValueOnce(checked.promise);
    await reachCodeStep(page);
    await page.user.type(codeField(), "424242{Enter}");

    expect(button("Checking code…")).toHaveAttribute("aria-busy", "true");
    expect(codeField()).toHaveAttribute("readonly");
    expect(button("Use a different email")).toBeDisabled();

    await act(async () => {
      page.auth.signInAs(ALICE);
      checked.resolve({ status: "complete" });
      await checked.promise;
    });
    expect(await screen.findByRole("heading", { name: "App at /app/courses/CS%20341" })).toBeVisible();
    expect(page.router.state.historyAction).toBe("REPLACE");
    expect(page.verify).toHaveBeenCalledExactlyOnceWith("424242");
    expect(success).toHaveBeenCalledExactlyOnceWith("Welcome back.");
  });

  it("says the account was created after a sign-up (AU-14)", async () => {
    const success = vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const page = renderSignInPage();
    page.start.mockResolvedValueOnce({ mode: "signup" });
    await reachCodeStep(page, "new.student@uwaterloo.ca");
    await page.user.type(codeField(), "424242");
    await page.user.click(button("Verify & create account"));
    expect(await screen.findByRole("heading", { name: "App at /app/chat" })).toBeVisible();
    expect(success).toHaveBeenCalledExactlyOnceWith("Account created. You’re signed in.");
  });

  it("goes in without a toast when the provider reports this browser signed in already (AU-14, AU-17)", async () => {
    const success = vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const page = renderSignInPage();
    page.verify.mockImplementationOnce(() => {
      page.auth.signInAs(ALICE);
      return Promise.resolve({ status: "alreadySignedIn" });
    });
    await reachCodeStep(page);
    await page.user.type(codeField(), "424242{Enter}");
    expect(await screen.findByRole("heading", { name: "App at /app/chat" })).toBeVisible();
    expect(success).not.toHaveBeenCalled();
  });

  it("never enters the app without a session, even when the code was accepted (AU-17, BUG-26)", async () => {
    vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const page = renderSignInPage();
    page.verify.mockResolvedValueOnce({ status: "complete" });
    await reachCodeStep(page);
    await page.user.type(codeField(), "424242{Enter}");
    await act(async () => {
      await Promise.resolve();
    });
    expect(page.visited).toEqual(["/auth"]);
    expect(button("Checking code…")).toBeDisabled();
  });

  it.each([
    ["invalid_code", "Invalid code. Please try again."],
    ["expired_code", "This code has expired. Please request a new one."],
    ["too_many_attempts", "Too many incorrect codes. Please request a new code and try again."],
  ] as const)("keeps the student on the code step after %s, with the reason announced and the code ready to retype (AU-18)", async (code, message) => {
    const page = renderSignInPage();
    page.verify.mockRejectedValueOnce(new AuthFlowError(code, message));
    await reachCodeStep(page);
    await page.user.type(codeField(), "000000{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(codeField()).toHaveAttribute("aria-invalid", "true");
    expect(descriptionOf(codeField())).toBe(`We sent a 6-digit code to x9demo@uwaterloo.ca. ${message}`);
    await waitFor(() => expect(codeField()).toHaveFocus());
    const input = codeField();
    if (!(input instanceof HTMLInputElement)) throw new Error("the code box is not an input");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6]);
    expect(page.url()).toBe("/auth");

    await page.user.type(codeField(), "4");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("stops with a sentence for students, linked to the address, when the account cannot be finished (AU-16)", async () => {
    const page = renderSignInPage();
    const message = "We couldn’t finish creating your account. Please email meet@goodbyequest.com.";
    page.start.mockResolvedValueOnce({ mode: "signup" });
    page.verify.mockRejectedValueOnce(new AuthFlowError("needs_unsupported_field", message));
    await reachCodeStep(page, "new.student@uwaterloo.ca");
    await page.user.type(codeField(), "424242{Enter}");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(within(alert).getByRole("link", { name: "meet@goodbyequest.com" })).toHaveAttribute("href", "mailto:meet@goodbyequest.com");
    expect(screen.queryByLabelText("6-digit code")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resend code" })).not.toBeInTheDocument();
    await waitFor(() => expect(button("Use a different email")).toHaveFocus());
    expect(page.url()).toBe("/auth");

    await page.user.click(button("Use a different email"));
    expect(emailField()).toHaveValue("new.student@uwaterloo.ca");
  });

  it("goes back to the email step with an explanation when the attempt has no session to finish with (AU-17)", async () => {
    const page = renderSignInPage();
    page.verify.mockRejectedValueOnce(new AuthFlowError("session_missing", "Your sign-in didn’t finish. Please enter your email again."));
    await reachCodeStep(page, "X9Demo@uwaterloo.ca");
    await page.user.type(codeField(), "424242{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your sign-in didn’t finish. Please enter your email again. Your address is still here when you press Continue.",
    );
    expect(emailField()).toHaveValue("X9Demo@uwaterloo.ca");
    await waitFor(() => expect(emailField()).toHaveFocus());
    expect(page.visited).toEqual(["/auth"]);
  });

  it("'Use a different email' returns with the typed email, clears code and error, and a new submit sends a new code (AU-19)", async () => {
    const page = renderSignInPage();
    page.verify.mockRejectedValueOnce(new AuthFlowError("invalid_code", "Invalid code. Please try again."));
    await reachCodeStep(page, "X9Demo@uwaterloo.ca");
    await page.user.type(codeField(), "000000{Enter}");
    await screen.findByRole("alert");

    await page.user.click(button("Use a different email"));
    expect(emailField()).toHaveValue("X9Demo@uwaterloo.ca");
    expect(emailField()).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(codeField()).toBeDisabled();
    expect(codeField()).toHaveValue("");

    await page.user.click(button("Continue"));
    await screen.findByText(/^We sent a 6-digit code to/);
    expect(page.start).toHaveBeenCalledTimes(2);
    expect(codeField()).toHaveValue("");
  });
});

describe("resending the code (AU-20)", () => {
  /** Lets time pass a second at a time, with React rendering after each, as in a browser. */
  function passSeconds(seconds: number) {
    for (let second = 0; second < seconds; second += 1) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }
  }

  it("waits 30 seconds, counting down, then sends a new code, says when, and starts the wait again", async () => {
    // 15:23:30 in Toronto.
    vi.useFakeTimers({ now: new Date("2027-01-11T20:23:30.000Z"), shouldAdvanceTime: true });
    const page = renderSignInPage();
    await reachCodeStep(page);
    await page.user.type(codeField(), "123");

    expect(button("Resend code")).toBeDisabled();
    expect(button("Resend code")).toHaveAccessibleDescription("in 0:30");
    passSeconds(6);
    expect(button("Resend code")).toHaveAccessibleDescription("in 0:24");
    passSeconds(23);
    expect(button("Resend code")).toHaveAccessibleDescription("in 0:01");
    passSeconds(1);
    expect(button("Resend code")).toBeEnabled();
    expect(screen.queryByText(/^in /)).not.toBeInTheDocument();

    // Now 15:24:00.
    await page.user.click(button("Resend code"));
    expect(await screen.findByText(/^We sent a new code to/)).toHaveTextContent("We sent a new code to x9demo@uwaterloo.ca at 15:24.");
    expect(page.resend).toHaveBeenCalledTimes(1);
    expect(codeField()).toHaveValue("");
    await waitFor(() => expect(codeField()).toHaveFocus());
    expect(button("Resend code")).toBeDisabled();
    expect(button("Resend code")).toHaveAccessibleDescription("in 0:30");

    // A minute on, typing redraws the line: it still says when the code was sent, not the time now.
    passSeconds(60);
    await page.user.type(codeField(), "4");
    expect(screen.getByText(/^We sent a new code to/)).toHaveTextContent("We sent a new code to x9demo@uwaterloo.ca at 15:24.");
  });

  it("says why, and never that a code was sent, when no new code could be sent, with the focus back on Resend (AU-24)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const page = renderSignInPage();
    const resent = deferred<undefined>();
    page.resend.mockReturnValueOnce(resent.promise);
    await reachCodeStep(page);
    passSeconds(30);
    await page.user.click(button("Resend code"));

    // A browser drops the focus to the body once the button is disabled. jsdom keeps it on the button
    // and ignores blur() on a disabled element, so put the focus on the body by way of an enabled one.
    expect(button("Sending a new code…")).toBeDisabled();
    codeField().focus();
    codeField().blur();
    expect(document.body).toHaveFocus();
    await act(async () => {
      resent.reject(new AuthFlowError("too_many_attempts", "Too many attempts. Please wait a few minutes and try again."));
      await resent.promise.catch(() => undefined);
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts. Please wait a few minutes and try again.");
    expect(screen.queryByText(/We sent a new code/)).not.toBeInTheDocument();
    expect(screen.getByText(/^We sent a 6-digit code to/)).toBeVisible();
    await waitFor(() => expect(button("Resend code")).toHaveFocus());
  });

  it("is busy while the new code is sent, and nothing else can be sent meanwhile", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const page = renderSignInPage();
    const resent = deferred<undefined>();
    page.resend.mockReturnValueOnce(resent.promise);
    await reachCodeStep(page);
    await page.user.type(codeField(), "424242");
    passSeconds(30);
    await page.user.click(button("Resend code"));

    expect(button("Sending a new code…")).toHaveAttribute("aria-busy", "true");
    expect(button("Verify & sign in")).toBeDisabled();
    expect(button("Use a different email")).toBeDisabled();
    await act(async () => {
      resent.resolve(undefined);
      await resent.promise;
    });
    expect(screen.getByText(/^We sent a new code to/)).toBeVisible();
    expect(page.verify).not.toHaveBeenCalled();
  });

  it("stays closed while the code is checked, even once the wait is over, and opens again after a refused code (AU-14)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const page = renderSignInPage();
    const checked = deferred<{ status: "complete" }>();
    page.verify.mockReturnValueOnce(checked.promise);
    await reachCodeStep(page);
    passSeconds(30);
    expect(button("Resend code")).toBeEnabled();

    await page.user.type(codeField(), "424242{Enter}");
    expect(button("Checking code…")).toHaveAttribute("aria-busy", "true");
    expect(button("Resend code")).toBeDisabled();
    expect(button("Resend code")).not.toHaveAccessibleDescription();

    await act(async () => {
      checked.reject(new AuthFlowError("invalid_code", "Invalid code. Please try again."));
      await checked.promise.catch(() => undefined);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid code. Please try again.");
    expect(button("Resend code")).toBeEnabled();
    expect(page.resend).not.toHaveBeenCalled();
  });

  it("starts the new wait at 0:30 the moment a late resend lands", async () => {
    // Time moves only when the test moves it, so a countdown carried over from the first code, which
    // would show a stale number until its next tick, cannot hide behind a clock that runs on by
    // itself. user-event waits on timers, so this test fires its events directly.
    vi.useFakeTimers();
    const page = renderSignInPage();
    fireEvent.change(emailField(), { target: { value: "x9demo@uwaterloo.ca" } });
    fireEvent.click(button("Continue"));
    await act(async () => {
      await page.start.mock.results[0]?.value;
    });
    expect(screen.getByText(/^We sent a 6-digit code to/)).toBeVisible();
    passSeconds(40);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    fireEvent.click(button("Resend code"));
    await act(async () => {
      await page.resend.mock.results[0]?.value;
    });
    expect(screen.getByText(/^We sent a new code to/)).toBeVisible();
    expect(button("Resend code")).toHaveAccessibleDescription("in 0:30");
  });

});

describe("the console (AU-25, BUG-60)", () => {
  it("gets nothing written to it through a sign-up, a refused code and a failed send", async () => {
    vi.spyOn(notify, "success").mockImplementation(() => undefined);
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const spies = methods.map((method) => vi.spyOn(console, method));
    const page = renderSignInPage();
    page.start.mockRejectedValueOnce(new AuthFlowError("unknown", CANT_SEND)).mockResolvedValueOnce({ mode: "signup" });
    page.verify.mockRejectedValueOnce(new AuthFlowError("invalid_code", "Invalid code. Please try again."));

    await submitEmail(page, "new.student@uwaterloo.ca");
    await screen.findByRole("alert");
    await page.user.click(button("Continue"));
    await page.user.type(await screen.findByLabelText("6-digit code"), "000000{Enter}");
    await screen.findByRole("alert");
    await page.user.clear(codeField());
    await page.user.type(codeField(), "424242{Enter}");
    await screen.findByRole("heading", { name: "App at /app/chat" });

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
