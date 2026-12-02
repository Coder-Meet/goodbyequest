import type { Locator, Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/axe";
import { expect, test } from "./support/fixtures";
import { createSchedule, goInApp } from "./support/app";
import { type FitOptions, LONG_MESSAGES, LONG_NAMES, overflowProblems, toastSentenceProblems } from "./support/fit";

/**
 * AI Chat (map 2.13, CH-01 to CH-47) in the demo build, desktop (1280px, the chat list in the rail)
 * and a 360px phone (the list behind "Chats"): arriving, sending with files, answers bound to their
 * thread, a reload while waiting, the chat list with search and delete, course chips, limits,
 * scrolling, the keyboard, sideways scroll and axe in both themes.
 */

const conversation = (page: Page) => page.getByRole("region", { name: "Conversation" });
const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
/** The conversation's title in the page head (the page's h1 is "AI Chat", for screen readers). */
const heading = (page: Page) => page.getByRole("main").locator("header").getByRole("heading", { level: 2 });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send" });

/** Thread 9288 has loaded (Send waits for that): its first question is on screen. */
const cs341Loaded = (page: Page) =>
  expect(conversation(page).getByText("I need to take CS 341 next term. Which lecture sections still have space?")).toBeVisible({ timeout: 15_000 });

/** The chat list: the rail's on desktop, the sheet's on a phone (opened by "Chats"). */
async function chatList(page: Page, isMobile: boolean): Promise<Locator> {
  if (isMobile) {
    await page.getByRole("button", { name: "Chats" }).click();
    return page.getByRole("dialog", { name: /Chats/ });
  }
  return page.getByRole("list", { name: "Chats" });
}

async function newChat(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole("button", { name: "New chat" }).click();
  else await page.getByRole("list", { name: "Chats" }).getByRole("button", { name: "New chat" }).click();
  await expect(heading(page)).toHaveText("New chat");
}

/** Nothing in the page scrolls sideways: the document and the shell's <main>. */
async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    "[document.documentElement.scrollWidth - window.innerWidth, (({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.getElementById('main-content'))]",
  );
  expect(overflow).toEqual([0, 0]);
}

test.describe("arriving", () => {
  test("a new student gets the welcome and six quick prompts; axe passes in both themes (CH-01, G-25)", async ({ page, openDemo, consoleErrors }) => {
    await openDemo("/app/chat", { scenario: "empty" });
    await expect(page.getByRole("heading", { name: "Ask about courses, sections, professors or your week." })).toBeVisible();
    await expect(page.getByRole("list", { name: "Quick prompts" }).getByRole("button")).toHaveText([
      "What are easy breadth electives?",
      "Show me CS courses about AI",
      "Help me build a schedule for next term",
      "Who teaches CS 135?",
      "What are bird courses at Waterloo?",
      "Compare CS 341 vs CS 350",
    ]);
    await expect(page.getByText("Answers can be wrong; check with UW before you enrol.")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors).toEqual([]);
  });

  test("a returning student lands in the most recent chat, with its URL and title (CH-02, CH-04)", async ({ page, openDemo }) => {
    await openDemo("/app/chat");
    await expect(page).toHaveURL(/\/app\/chat\/9301$/);
    await expect(heading(page)).toHaveText("Chat from 17 Nov");
    await expect(page).toHaveTitle("Chat from 17 Nov · GoodbyeQuest");
    await openDemo("/app/chat/9288");
    await expect(heading(page)).toHaveText("I need to take CS 341 next term. Which l…");
    await openDemo("/app/chat/123456");
    // The new chat opens at its top, so the notice saying why is on screen, also on a phone.
    await expect(page.getByText("That chat isn’t here any more, so this is a new one.")).toBeInViewport();
    await expect(page).toHaveURL(/\/app\/chat$/);
  });
});

test.describe("a conversation", () => {
  test("sends, waits honestly, and prints the answer with its lookups, chips and card; axe passes (CH-05, CH-10, CH-13, CH-16, G-25)", async ({
    page,
    openDemo,
    consoleErrors,
  }) => {
    await openDemo("/app/chat/9288", { scenario: "slow" });
    await cs341Loaded(page);
    await box(page).fill("Add ECON 101 to my schedule");
    await box(page).press("Enter");
    await expect(conversation(page).getByText("Add ECON 101 to my schedule")).toBeVisible();
    await expect(conversation(page).getByRole("status").filter({ hasText: "Waiting for a reply" })).toBeVisible();
    await expect(sendButton(page)).toBeDisabled();
    await expect(page.getByText("Send is off while a reply is on its way. You can keep typing.")).toBeVisible();
    await box(page).fill("typed while waiting");

    const card = conversation(page).getByRole("group", { name: "Proposed changes" });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(conversation(page).getByRole("list", { name: "What the advisor looked up" }).last()).toBeVisible();
    await expect(conversation(page).getByRole("link", { name: "ECON 101" })).toBeVisible();
    await expect(box(page)).toHaveValue("typed while waiting");
    await expectNoSidewaysScroll(page);
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
    expect(consoleErrors.filter((error) => !/status of 4\d\d/.test(error))).toEqual([]);
  });

  test("a course chip previews the course and opens it inside the app, so nothing reloads (CH-36, CH-37)", async ({ page, openDemo, isMobile }) => {
    await openDemo("/app/chat/9288");
    await cs341Loaded(page);
    await box(page).fill("Tell me about ECON 101");
    await box(page).press("Enter");
    const chip = conversation(page).getByRole("link", { name: "ECON 101" });
    await expect(chip).toBeVisible();
    if (!isMobile) {
      // The sticky box sits at the foot of the window at the end of an answer with chips (spec f).
      const gapUnderBox = () =>
        page.evaluate(`(() => {
          let foot = document.querySelector("#main-content textarea");
          while (foot !== null && getComputedStyle(foot).position !== "sticky") foot = foot.parentElement;
          return foot === null ? Infinity : window.innerHeight - foot.getBoundingClientRect().bottom;
        })()`);
      await expect.poll(gapUnderBox).toBeLessThanOrEqual(16);
    }
    await page.evaluate("window.__stillTheSamePage = true");
    const preview = page.getByRole("article", { name: /^ECON 101/ });
    if (isMobile) {
      await chip.tap();
      await expect(preview).toBeVisible();
      await expect(page).toHaveURL(/\/app\/chat\/9288(\?|$)/);
      await preview.getByRole("link", { name: /View details/ }).tap();
    } else {
      await chip.hover();
      await expect(preview).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(preview).toBeHidden();
      await chip.focus();
      await expect(preview).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(preview.getByRole("link", { name: /View details/ })).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect(page).toHaveURL(/\/app\/courses\/ECON%20101$/);
    expect(await page.evaluate("window.__stillTheSamePage === true")).toBe(true);
  });

  test("files attach by the picker, a refused one is named, and a message of only a file is sent with its chip (CH-34, CH-35, CH-12)", async ({
    page,
    openDemo,
  }) => {
    await openDemo("/app/chat", { scenario: "empty" });
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach" }).click();
    await (await chooser).setFiles([
      { name: "degree-audit.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 demo") },
      { name: "notes.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("docx") },
    ]);
    const attached = page.getByRole("group", { name: "Attached files" });
    await expect(attached.getByText("degree-audit.pdf")).toBeVisible();
    await expect(attached.getByRole("alert")).toContainText("notes.docx");
    await expect(
      page.getByText("PDFs are read from the start, about the first 10 pages. Text from PDFs is kept with the chat until you delete it.", {
        exact: true,
      }),
    ).toBeVisible();
    await sendButton(page).click();
    await expect(heading(page)).toHaveText("Attachment: degree-audit.pdf", { timeout: 15_000 });
    await expect(conversation(page).getByRole("list", { name: "Attached files" }).getByText("degree-audit.pdf")).toBeVisible();
  });

  test("files dragged over the chat show the drop overlay, and a drop outside it never opens the file (CH-34, CH-35)", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, "Dragging files is a pointer gesture.");
    await openDemo("/app/chat", { scenario: "empty" });
    const transfer = await page.evaluateHandle(
      '(() => { const data = new DataTransfer(); data.items.add(new File(["png"], "screenshot.png", { type: "image/png" })); return data; })()',
    );
    await conversation(page).dispatchEvent("dragenter", { dataTransfer: transfer });
    await expect(page.getByText("Drop files to attach")).toBeVisible();
    await conversation(page).dispatchEvent("drop", { dataTransfer: transfer });
    await expect(page.getByRole("group", { name: "Attached files" }).getByText("screenshot.png")).toBeVisible();
    await expect(page.getByText("Images are not stored.", { exact: true })).toBeVisible();
    // A browser opens a file dropped where nothing takes it, unless dragover and drop are cancelled.
    const cancelledOutside = await page.evaluate(`(() => {
      const data = new DataTransfer();
      data.items.add(new File(["png"], "screenshot.png", { type: "image/png" }));
      const nav = document.querySelector("nav");
      return ["dragover", "drop"].map((type) => {
        const event = new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
        nav.dispatchEvent(event);
        return event.defaultPrevented;
      });
    })()`);
    expect(cancelledOutside).toEqual([true, true]);
  });
});

test.describe("answers stay in their own thread", () => {
  test("switching chat while waiting never mixes them, and the answer is there on return (CH-14, CH-17)", async ({ page, openDemo, isMobile }) => {
    await openDemo("/app/chat/9288", { scenario: "slow" });
    await cs341Loaded(page);
    await box(page).fill("Is CS 341 hard?");
    await box(page).press("Enter");
    await expect(conversation(page).getByText("Waiting for a reply")).toBeVisible();
    const list = await chatList(page, isMobile);
    await list.getByRole("link", { name: /easy humanities/ }).click();
    await expect(heading(page)).toHaveText(/easy humanities/);
    await expect(page.getByText("Send is off while a reply in another chat is on its way. You can keep typing.")).toBeVisible();
    await expect(page.getByText("Send is off while a reply in another chat is on its way. You can keep typing.")).toBeHidden({ timeout: 15_000 });
    await expect(conversation(page).getByText("Is CS 341 hard?")).toHaveCount(0);
    await (await chatList(page, isMobile)).getByRole("link", { name: /CS 341 next term/ }).click();
    await expect(conversation(page).getByText("Is CS 341 hard?")).toBeVisible();
    await expect(conversation(page).getByText("Waiting for a reply")).toHaveCount(0);
  });

  test("a reload while waiting keeps the question waiting, then offers Retry with it back in the box (CH-18)", async ({ page, openDemo }) => {
    test.setTimeout(90_000);
    await openDemo("/app/chat/9288", { scenario: "slow" });
    await cs341Loaded(page);
    await box(page).fill("Which tutorial fits?");
    await box(page).press("Enter");
    await expect(conversation(page).getByText("Waiting for a reply")).toBeVisible();
    // The demo's data starts over on a reload, so this answer never comes.
    await page.reload();
    await page.waitForFunction("window.__GQ_DEMO__ === true");
    // The slow scenario takes 2 to 5 seconds to load the thread again.
    await expect(conversation(page).getByText("Which tutorial fits?")).toBeVisible({ timeout: 15_000 });
    await expect(conversation(page).getByText("Waiting for a reply")).toBeVisible();
    await expect(box(page)).toHaveValue("");
    await expect(page.getByText("No answer came for that question while the page reloaded.")).toBeVisible({ timeout: 45_000 });
    await expect(box(page)).toHaveValue("Which tutorial fits?");
    await expect(conversation(page).getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  test("a new chat stays new after another page, and keeps its draft (CH-03, CH-44)", async ({ page, openDemo, isMobile }) => {
    await openDemo("/app/chat/9288");
    await newChat(page, isMobile);
    await box(page).fill("A question for later");
    await page.getByRole("link", { name: "Courses" }).first().click();
    await expect(page).toHaveURL(/\/app\/courses/);
    await page.getByRole("link", { name: /Chat/ }).first().click();
    await expect(heading(page)).toHaveText("New chat");
    await expect(box(page)).toHaveValue("A question for later");
    await page.reload();
    await expect(box(page)).toHaveValue("A question for later");
  });
});

test.describe("the chat list", () => {
  test("search, no match, and delete after asking; axe passes with it open (CH-26, CH-27, CH-31, CH-32)", async ({ page, openDemo, isMobile }) => {
    await openDemo("/app/chat/9288");
    if (!isMobile) await page.getByRole("list", { name: "Chats" }).getByRole("button", { name: "All chats · 3 of 30" }).click();
    else await page.getByRole("button", { name: "Chats" }).click();
    const dialog = page.getByRole("dialog", { name: /Chats/ });
    await expect(dialog.getByRole("link")).toHaveCount(3);
    await expect(dialog.getByRole("link", { name: /CS 341 next term/ })).toHaveAttribute("aria-current", "page");
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });

    await dialog.getByRole("searchbox", { name: "Search chat titles" }).fill("cs 350");
    await expect(dialog.getByText("No chats match “cs 350”.")).toBeVisible();
    await dialog.getByRole("button", { name: "Clear search" }).click();

    await dialog.getByRole("button", { name: /Delete chat: What are some easy humanities/ }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Your schedules and watchlist are not touched.");
    await confirm.getByRole("button", { name: "Delete chat" }).click();
    await expect(page.getByText("Chat deleted")).toBeVisible();
    await expect(dialog.getByRole("link")).toHaveCount(2);
  });

  test("the open chat is deleted from the head, and a new chat takes its place (CH-31)", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, "The head’s Delete chat is a desktop control; phones delete from the sheet.");
    await openDemo("/app/chat/9288");
    await page.getByRole("button", { name: "Delete chat" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete chat" }).click();
    await expect(heading(page)).toHaveText("New chat");
    await expect(page).toHaveURL(/\/app\/chat$/);
  });
});

test.describe("limits and notices", () => {
  test("the warm-up reply is a notice with Send again, not a message (CH-25)", async ({ page, openDemo }) => {
    await openDemo("/app/chat/9288", { scenario: "warming-up" });
    await cs341Loaded(page);
    await box(page).fill("Hello?");
    await box(page).press("Enter");
    await expect(page.getByText("The advisor is warming up after a restart. This usually takes 10 to 20 seconds.")).toBeVisible();
    await expect(box(page)).toHaveValue("Hello?");
    await expect(page.getByRole("button", { name: "Send again" })).toBeVisible();
  });

  test("a turn the server reports failed (200 with status error) is the designed error row with Retry, the message back in the box, never the server’s apology; Retry answers; axe passes (rehearsal 2026-11-27)", async ({
    page,
    openDemo,
    isMobile,
    consoleErrors,
  }) => {
    await openDemo("/app/chat/9288", { scenario: "ai-error" });
    await cs341Loaded(page);
    await box(page).fill("Which tutorial fits around LEC 003?");
    await box(page).press("Enter");
    const row = conversation(page).getByRole("alert");
    await expect(row).toContainText("The advisor couldn’t answer that one.");
    await expect(row).toContainText("Your message is back in the box below.");
    await expect(box(page)).toHaveValue("Which tutorial fits around LEC 003?");
    await expect(conversation(page)).not.toContainText("encountered an error");
    // The failed turn used none of the thread's messages (the count is in the desktop page head).
    if (!isMobile) await expect(page.getByText("13 of 15 messages left")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectNoAxeViolations(page, { colorScheme: "light" });

    await row.getByRole("button", { name: "Retry" }).click();
    await expect(conversation(page).getByText("It didn’t count toward this chat’s 15 messages.")).toBeVisible({ timeout: 15_000 });
    if (!isMobile) await expect(page.getByText("12 of 15 messages left")).toBeVisible();
    await expect(box(page)).toHaveValue("");
    // The first attempt stays in the thread as history: its question and the failure, not read out.
    await expect(conversation(page).getByRole("alert")).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
  });

  test("the server’s deadline (status timeout) is the designed timeout line with Retry, and an answer stopped at the step limit keeps its note (rehearsal 2026-11-27)", async ({ page, openDemo }) => {
    await openDemo("/app/chat/9288", { scenario: "ai-timeout" });
    await cs341Loaded(page);
    await box(page).fill("Compare every lecture of CS 341");
    await box(page).press("Enter");
    const row = conversation(page).getByRole("alert");
    await expect(row).toContainText("That query was a bit complex and timed out. Try breaking it into smaller questions.");
    await expect(row.getByRole("button", { name: "Retry" })).toBeEnabled();
    await expect(box(page)).toHaveValue("Compare every lecture of CS 341");

    await openDemo("/app/chat/9288", { scenario: "ai-step-limit" });
    await cs341Loaded(page);
    await box(page).fill("Compare every CS course");
    await box(page).press("Enter");
    await expect(conversation(page).getByText(/The advisor stopped before finishing, so this answer may be incomplete\./)).toBeVisible({ timeout: 15_000 });
    await expect(box(page)).toHaveValue("");
  });

  test("a full thread is read-only with Start a new chat, and the spent budget locks the box (CH-19, CH-24)", async ({ page, openDemo, isMobile }) => {
    await openDemo("/app/chat", { scenario: "ai-limit" });
    let list = await chatList(page, isMobile);
    if (!isMobile) {
      await list.getByRole("button", { name: /All chats/ }).click();
      list = page.getByRole("dialog", { name: /Chats/ });
    }
    await list.getByRole("link", { name: /Planning my 3A term/ }).click();
    await expect(page.getByText(/1 of 15 messages left/)).toBeVisible();
    await box(page).fill("My last question");
    await box(page).press("Enter");
    await expect(page.getByText("You’ve reached the $5.00 AI usage limit. Courses, schedules and the watchlist still work.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: "Email meet@goodbyequest.com" })).toBeVisible();
    await expect(box(page)).toHaveCount(0);
  });
});

test.describe("reading and the keyboard", () => {
  test("new answers scroll into view at the end, and never pull a reader away from older messages (CH-33)", async ({ page, openDemo }) => {
    await openDemo("/app/chat/9301", { scenario: "slow" });
    await expect(conversation(page).getByText("what do i need before CS 479?")).toBeVisible({ timeout: 15_000 });
    const main = "document.getElementById('main-content')";
    const atEnd = () => page.evaluate(`(({ scrollHeight, scrollTop, clientHeight }) => scrollHeight - scrollTop - clientHeight < 60)(${main})`);
    await expect.poll(atEnd).toBe(true);

    await box(page).fill("Is CS 479 worth it?");
    await box(page).press("Enter");
    await expect(conversation(page).getByText("Waiting for a reply")).toBeVisible();
    await page.evaluate(`${main}.scrollTo({ top: 0 })`);
    await expect(conversation(page).getByText("Waiting for a reply")).toHaveCount(0, { timeout: 15_000 });
    expect(await page.evaluate(`${main}.scrollTop`)).toBeLessThan(40);

    await page.evaluate(`${main}.scrollTo({ top: ${main}.scrollHeight })`);
    await expect.poll(atEnd).toBe(true);
    await box(page).fill("And the prerequisites?");
    await box(page).press("Enter");
    await expect(conversation(page).getByText("Waiting for a reply")).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(atEnd).toBe(true);

    // An answer can grow after it is printed (its chips and card come a moment later): the view
    // follows while the reader is at the end, and never otherwise.
    const grow = (px: number) => page.evaluate(`document.querySelector('section[aria-label="Conversation"] > div').style.paddingBottom = "${px}px"`);
    const nextFrames = () => page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    await grow(640);
    await expect.poll(atEnd).toBe(true);
    await page.evaluate(`${main}.scrollTo({ top: 0 })`);
    await nextFrames();
    await grow(1280);
    await nextFrames();
    expect(await page.evaluate(`${main}.scrollTop`)).toBeLessThan(40);
  });

  test("works by keyboard: a quick prompt, Shift+Enter for a line, Enter to send (CH-05, CH-07, G-21)", async ({ page, openDemo, isMobile }) => {
    test.skip(isMobile, "A keyboard check.");
    await openDemo("/app/chat", { scenario: "empty" });
    await box(page).focus();
    await page.keyboard.type("first line");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("second line");
    await expect(box(page)).toHaveValue("first line\nsecond line");
    await page.keyboard.press("Enter");
    await expect(conversation(page).getByText(/first line\s+second line/)).toBeVisible();
    await expect(heading(page)).toHaveText("first line second line", { timeout: 15_000 });

    await page.getByRole("button", { name: "New chat" }).first().click();
    const prompt = page.getByRole("button", { name: "Show me CS courses about AI" });
    await prompt.focus();
    await expect(prompt).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(conversation(page).getByText("Show me CS courses about AI")).toBeVisible();
  });

  test("keeps a wide table in a reply scrolling inside its own region, never the page, on a 360px phone (G-23)", async ({ page, openDemo, isMobile }) => {
    test.skip(!isMobile, "Runs in the phone project.");
    await openDemo("/app/chat/9301");
    const table = conversation(page).getByRole("region", { name: /^Table: Class, Section, Days, Time, Enrolled/ });
    await expect(table).toBeVisible();
    await expect(table).toHaveAttribute("tabindex", "0");
    await expectNoSidewaysScroll(page);
    // Scrolled to its far end, the table moves inside its region; the page stays put.
    await table.evaluate((region: { scrollLeft: number; scrollWidth: number }) => {
      region.scrollLeft = region.scrollWidth;
    });
    await expect(table.getByRole("row").last().getByRole("cell").last()).toBeInViewport();
    await expectNoSidewaysScroll(page);
  });

  test("fits a 360px phone: no sideways scroll, the box above the tab bar, 44px controls (G-23, SH-15)", async ({ page, openDemo, isMobile }) => {
    test.skip(!isMobile, "Runs in the phone project.");
    await openDemo("/app/chat/9288");
    await cs341Loaded(page);
    await expectNoSidewaysScroll(page);
    const composer = await box(page).boundingBox();
    const tabBar = await page.getByRole("navigation", { name: "Main" }).last().boundingBox();
    expect(composer).not.toBeNull();
    expect(tabBar).not.toBeNull();
    if (composer !== null && tabBar !== null) expect(composer.y + composer.height).toBeLessThanOrEqual(tabBar.y);
    for (const control of [page.getByRole("button", { name: "Chats" }), page.getByRole("button", { name: "New chat" }), sendButton(page)]) {
      const size = await control.boundingBox();
      expect(size?.height).toBeGreaterThanOrEqual(44);
    }
    await expectNoAxeViolations(page, { colorScheme: "light" });
    await expectNoAxeViolations(page, { colorScheme: "dark" });
  });

  for (const [kind, message] of Object.entries(LONG_MESSAGES)) {
    test(`breaks a sent ${message.length}-character ${kind} message inside its turn: no sideways scroll at 360 and 390px, nor at 1280px (G-23, ruling 12B)`, async ({
      page,
      openDemo,
      isMobile,
      consoleErrors,
    }) => {
      await openDemo("/app/chat", { scenario: "empty" });
      await box(page).fill(message);
      await box(page).press("Enter");
      const turn = conversation(page).getByText(message, { exact: true }).locator("..");
      await expect(turn).toBeVisible();
      // The answer, under its key "Advisor 10:23"; by then the new chat has its own address.
      await expect(conversation(page).getByText(/^Advisor \d\d:\d\d$/)).toBeVisible({ timeout: 15_000 });
      await expect(page).toHaveURL(/\/app\/chat\/\d+$/);
      await expect(turn).toBeVisible();
      for (const width of isMobile ? [360, 390] : [1280]) {
        const at = `at ${width}px`;
        await page.setViewportSize({ width, height: 780 });
        await expectNoSidewaysScroll(page);
        expect(await turn.evaluate(overflowProblems), at).toEqual([]);
        // The page head's title ends in an ellipsis by design; nothing in the page reaches past its edges.
        expect(await page.locator("#main-content").evaluate(overflowProblems, { allowTruncation: true }), at).toEqual([]);
        // The title the server made from the message: the rail's recent chats end it in an ellipsis,
        // as drawn; the list of every chat breaks it onto two lines at most.
        if (!isMobile) {
          const recent = page.getByRole("list", { name: "Chats" });
          await expect(recent.getByRole("link").filter({ hasText: message.slice(0, 24) })).toBeVisible();
          expect(await recent.evaluate(overflowProblems, { allowTruncation: true }), at).toEqual([]);
        }
        await page.getByRole("button", { name: isMobile ? "Chats" : /^All chats/ }).click();
        const chats = page.getByRole("dialog", { name: /Chats/ });
        await expect(chats.getByRole("link").filter({ hasText: message.slice(0, 24) })).toBeVisible();
        expect(await chats.evaluate(overflowProblems), at).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(chats).toBeHidden();
      }
      expect(consoleErrors).toEqual([]);
    });
  }

  for (const kind of ["spaced", "unbroken"] as const) {
    const name = LONG_NAMES[kind];
    test(`keeps the ${kind} ${name.length}-character schedule name inside a proposal card, chosen and applied, at 1280, 390 and 360px (G-23, ruling 12B)`, async ({
      page,
      openDemo,
      isMobile,
      consoleErrors,
    }) => {
      await openDemo("/app/schedule");
      await createSchedule(page, name);
      // In the page: a reload would start the demo's data again, without the schedule just made.
      await goInApp(page, "/app/chat/9288");
      await cs341Loaded(page);
      await box(page).fill("Add CS 135 to my schedule");
      await box(page).press("Enter");
      const card = conversation(page).getByRole("group", { name: "Proposed changes" });
      await expect(card).toBeVisible({ timeout: 15_000 });
      await card.getByRole("combobox", { name: /^Schedule to change/ }).click();
      await page.getByRole("option", { name }).click();
      const fits = async (part: Locator, options: FitOptions) => {
        for (const width of isMobile ? [390, 360] : [1280]) {
          await page.setViewportSize({ width, height: 780 });
          await expectNoSidewaysScroll(page);
          expect(await part.evaluate(overflowProblems, options), `at ${width}px`).toEqual([]);
        }
      };
      // The chooser ends the name in an ellipsis, as it does any name longer than its 240px.
      await expect(card.getByRole("combobox", { name: /^Schedule to change/ })).toContainText(name);
      await fits(card, { allowTruncation: true });
      await card.getByRole("button", { name: /^Apply (P1|\d changes)$/ }).click();
      // The success toast names the schedule in its sentence, which wraps; its action stays "Open
      // schedule" (release rehearsal rerun, 2026-12-01: an "Open <name>" action left the sentence 0px).
      const toast = page.locator("[data-sonner-toast]").filter({ hasText: /^Applied \d changes? to / }).filter({ hasText: name });
      await expect(toast).toBeVisible();
      await expect(toast.getByRole("button", { name: "Open schedule", exact: true })).toBeVisible();
      for (const width of isMobile ? [390, 360] : [1280]) {
        await page.setViewportSize({ width, height: 780 });
        // Held while measured: Sonner pauses a toast under the pointer.
        await toast.hover();
        expect(await toast.evaluate(toastSentenceProblems), `the toast at ${width}px`).toEqual([]);
        expect(await toast.evaluate(overflowProblems), `the toast at ${width}px`).toEqual([]);
      }
      const applied = conversation(page).getByRole("group", { name: "Applied changes" });
      await expect(applied).toContainText(`Applied to ${name}`);
      // The new schedule had no classes, so nothing conflicts: the card offers to open it.
      await expect(applied.getByRole("button", { name: `Open ${name}`, exact: true })).toBeVisible();
      await fits(applied, {});
      expect(consoleErrors).toEqual([]);
    });
  }
});
