/* global Buffer, document, window, getComputedStyle, DataTransfer, DragEvent, ClipboardEvent, File */
// The AI kit in a browser: its specimen page on mock routes (Plan A, the CS 341 conversation, uploads),
// on a desktop and a 360px phone. Run with playwright.specimen.config.mjs.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PAGE = "/src/features/ai-kit/testing/specimen/index.html";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** One line per violation and element, so a failure says what to fix. */
const describeViolations = (violations) =>
  violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(" ")} — ${violation.help}`)).join("\n");

/** Opens the page (one state, or all of them) once the mock routes run, and collects console errors. */
async function open(page, state = null) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(state === null ? PAGE : `${PAGE}?state=${state}`);
  await page.waitForFunction(() => window.__specimenReady === true);
  return errors;
}

const card = (page, name = "Proposed changes") => page.getByRole("group", { name, exact: true });

test("draws every state with no console errors and passes axe in both themes (G-21, G-25)", async ({ page }) => {
  const errors = await open(page);
  await expect(page.getByRole("heading", { level: 1, name: "AI kit" })).toBeVisible();
  // The cards have their schedules, so their fit lines and pickers are drawn.
  await expect(page.locator('[data-state="proposal-clash"]').getByText("Clashes with")).toBeVisible();
  await expect(page.locator('[data-state="proposal-loading"]').getByText("Loading schedules…")).toBeVisible();
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${colorScheme}\\b`));
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations, describeViolations(violations)).toEqual([]);
  }
  expect(errors).toEqual([]);
});

test("fits a 360px phone with no sideways scroll, the composer’s controls are 44px to tap, and no code prints under 12px (G-23)", async ({ page, isMobile }) => {
  test.skip(!isMobile, "The phone layout");
  await open(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const composer = page.locator('[data-state="live"] form');
  for (const control of [composer.getByRole("button", { name: "Attach", exact: true }), composer.getByRole("button", { name: "Send", exact: true }), composer.getByRole("textbox")]) {
    const box = await control.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // A code inside a 12px line (a reason, a refusal, the watch line) is set at 12px, not 0.93em (spec m.11).
  const codeSizes = await page
    .getByRole("group", { name: "Proposed changes", exact: true })
    .locator(".cx")
    .evaluateAll((codes) => codes.map((code) => Number.parseFloat(getComputedStyle(code).fontSize)));
  expect(codeSizes.length).toBeGreaterThan(0);
  expect(Math.min(...codeSizes)).toBeGreaterThanOrEqual(12);
  // Wide tables scroll inside the reply, not the page.
  const table = page.locator('[data-state="table"]').getByRole("region", { name: /^Table:/ });
  await expect(table).toHaveCSS("overflow-x", "auto");
});

test("applies the card: P1 swapped, P2 refused with what is still true, and Undo brings the card back (PC-12 to PC-15)", async ({ page }) => {
  const errors = await open(page, "conversation");
  const proposals = card(page);
  await expect(proposals.getByRole("combobox", { name: "Schedule to change, Winter 2027" })).toHaveText("Plan A");
  await proposals.getByRole("button", { name: "Apply 2 changes" }).click();
  await expect(proposals.getByRole("button", { name: "Applying 2 changes…" })).toBeDisabled();
  await expect(proposals.getByRole("button", { name: "Dismiss" })).toBeDisabled();

  const result = card(page, "Applied changes");
  await expect(result.getByText("1 of 2 applied")).toBeVisible();
  const [done, refused] = await result.getByRole("listitem").all();
  await expect(done).toContainText("SwappedCS 341 LEC 001 → LEC 003");
  await expect(refused).toContainText("Not applied");
  // Worded from the server's code (term_mismatch), as m.5 draws it.
  await expect(refused).toContainText("The server refused it: when it checked, it found no class 5998 in Winter 2027 (term_mismatch).");
  await expect(refused).toContainText("TUT 101 is still in Plan A, so you still have a tutorial.");
  await expect(page.getByText(/^Applied \d/)).toHaveCount(0);

  await result.getByRole("button", { name: "Undo P1" }).click();
  await expect(card(page).getByText("Proposed changes (2)")).toBeVisible();
  expect(errors).toEqual([]);
});

test("offers Try P2 again for a change the server could not save, applies it alone on the second try, and passes axe in each state (m.5)", async ({ page }) => {
  const errors = await open(page, "apply-retry");
  const proposals = card(page);
  await expect(proposals.getByRole("combobox", { name: "Schedule to change, Winter 2027" })).toHaveText("Plan A");
  await proposals.getByRole("button", { name: "Apply 2 changes" }).click();

  const result = card(page, "Applied changes");
  await expect(result.getByText("1 of 2 applied")).toBeVisible();
  const second = result.getByRole("listitem").nth(1);
  await expect(second).toContainText("Not applied");
  await expect(second).toContainText("The server couldn’t save it this time, so it wrote nothing. A second try usually goes through.");
  await expect(second).toContainText("TUT 101 is still in Plan A, so you still have a tutorial.");
  // A second try is the remedy here, so the card does not send the student back to the advisor.
  await expect(second.getByRole("button", { name: "Ask for another tutorial" })).toHaveCount(0);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations, describeViolations(violations)).toEqual([]);
  }

  await second.getByRole("button", { name: "Try P2 again" }).click();
  // Applying: the row's own button says so while the server works.
  await expect(second.getByRole("button", { name: "Applying P2…" })).toBeDisabled();
  await expect(result.getByRole("button", { name: "Undo P1" })).toBeDisabled();

  await expect(result.getByText("Applied to Plan A")).toBeVisible();
  await expect(second).toContainText("SwappedCS 341 TUT 101 → TUT 104");
  await expect(result.getByRole("button", { name: "Undo 2 changes" })).toBeEnabled();
  // The first apply sent both swaps; the second try sent P2 alone.
  expect(await page.evaluate(() => window.__specimenApplies)).toEqual([
    [
      ["swap", 5891, 5607],
      ["swap", 6000, 5997],
    ],
    [["swap", 6000, 5997]],
  ]);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(violations, describeViolations(violations)).toEqual([]);
  expect(errors).toEqual([]);
});

test("keeps the card when the server refuses every change: one error, why under the row, and Apply again (PC-14)", async ({ page }) => {
  const errors = await open(page, "apply-refused");
  const proposals = card(page);
  await proposals.getByRole("button", { name: "Apply P1" }).click();
  await expect(proposals.getByRole("alert")).toHaveText("No changes were applied. Plan A is unchanged.");
  await expect(proposals.getByRole("listitem")).toContainText("Nothing was added to Plan A.");
  await expect(proposals.getByRole("button", { name: "Apply P1" })).toBeEnabled();
  await expect(page.getByRole("group", { name: "Applied changes" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("offers Watch on a full section with the slots left, then shows it as Watching (spec m.3)", async ({ page }) => {
  const errors = await open(page, "schedule-ai");
  const proposals = card(page);
  await expect(proposals.getByText("Full too, like LEC 003.")).toBeVisible();
  await expect(proposals.getByText("1 of 5 watchlist slots left")).toBeVisible();
  await proposals.getByRole("button", { name: "Watch LEC 001" }).click();
  await expect(proposals.getByRole("link", { name: "CS 479 LEC 001 is on your watchlist. Open watchlist" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("works the card from the keyboard: details, removing a row, and Apply, with P2's reason under P2 (G-21, PC-09)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Keyboard on a desktop");
  await open(page, "conversation");
  const proposals = card(page);
  await expect(proposals.getByRole("combobox")).toHaveText("Plan A");
  const details = proposals.getByRole("button", { name: "Details" }).first();
  await details.focus();
  await page.keyboard.press("Enter");
  await expect(proposals.getByRole("button", { name: "Hide details" })).toHaveAttribute("aria-expanded", "true");
  await expect(proposals.getByText("On campus, not posted yet").first()).toBeVisible();

  await proposals.getByRole("button", { name: "Remove P1 from this proposal" }).focus();
  await page.keyboard.press("Enter");
  await expect(proposals.getByText("Proposed changes (1)")).toBeVisible();
  // The removed row took its button with it; focus stays on the card, not the page body.
  await expect(proposals).toBeFocused();
  const apply = proposals.getByRole("button", { name: "Apply P2" });
  await apply.focus();
  await expect(apply).toBeFocused();
  await page.keyboard.press("Enter");
  // The mock refuses P2 (its class is not in the term): the reason sits under P2, the only row left.
  await expect(proposals.getByRole("alert")).toHaveText("No changes were applied. Plan A is unchanged.");
  await expect(proposals).toBeFocused();
  const [left] = await proposals.getByRole("listitem").all();
  await expect(left).toContainText("P2");
  await expect(left).toContainText("TUT 101 is still in Plan A, so you still have a tutorial.");
});

test("sends a message with a picked file: the refused file named, the upload first, then the reply (AI-05, AI-14, CH-34, CH-35)", async ({ page }) => {
  await open(page, "live");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach", exact: true }).click();
  await (await chooser).setFiles([
    { name: "degree-audit.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 audit") },
    { name: "notes.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("docx") },
  ]);
  const files = page.getByRole("group", { name: "Attached files" });
  await expect(files.getByText("degree-audit.pdf")).toBeVisible();
  await expect(files.getByRole("alert")).toHaveText("notes.docx wasn’t attached. PDF, PNG, JPG, WEBP or GIF, up to 10MB.");

  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Compare CS 341 with CS 350");
  await box.press("Enter");
  await expect(page.getByText("Uploading")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Waiting for a reply" })).toBeVisible();
  await expect(page.getByText("Send is off while a reply is on its way. You can keep typing.")).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(box).toBeEditable();
  await expect(page.getByText("Read degree-audit.pdf.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Attached files" }).getByText("degree-audit.pdf")).toBeVisible();
  expect(await page.evaluate(() => window.__specimenUploads?.map((upload) => upload.name))).toEqual(["degree-audit.pdf"]);
});

test("puts a failed message back in the box with Retry, never as an AI message (AI-18, CH-23)", async ({ page }) => {
  await open(page, "live");
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Please fail this one");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const row = page.getByRole("alert").filter({ hasText: "The advisor couldn’t answer that one." });
  await expect(row).toBeVisible();
  await expect(row.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(box).toHaveValue("Please fail this one");
  await expect(page.getByText(/^Error/)).toHaveCount(0);
});

test("attaches a dropped image made smaller first, and a pasted screenshot (AI-14, BE-06)", async ({ page }) => {
  await open(page, "live");
  const zone = page.locator("[data-live-zone]");
  // A photo-like 3,000 × 2,000 PNG of several MB (a gradient with grain, which PNG cannot squeeze),
  // drawn in the page and dropped on the conversation.
  await zone.evaluate(async (element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 3000;
    canvas.height = 2000;
    const context = canvas.getContext("2d");
    const pixels = context.createImageData(3000, 2000);
    for (let index = 0; index < pixels.data.length; index += 4) {
      const x = (index / 4) % 3000;
      const grain = Math.floor(Math.random() * 8);
      pixels.data[index] = 80 + Math.floor(x / 30) + grain;
      pixels.data[index + 1] = 150 + grain;
      pixels.data[index + 2] = 220 - grain;
      pixels.data[index + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "timetable.png", { type: "image/png" }));
    for (const type of ["dragenter", "dragover", "drop"]) element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.getByRole("group", { name: "Attached files" }).getByText("timetable.png")).toBeVisible();

  await page.getByRole("textbox", { name: "Message" }).evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["png"], "screenshot.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
  });
  await expect(page.getByRole("group", { name: "Attached files" }).getByText("screenshot.png")).toBeVisible();

  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Read timetable.png, screenshot.png.")).toBeVisible();
  const uploads = await page.evaluate(() => window.__specimenUploads);
  expect(uploads?.[0]).toMatchObject({ name: "timetable.jpg", type: "image/jpeg" });
  expect(uploads?.[1]).toMatchObject({ name: "screenshot.png", type: "image/png" });
});

test("shows the drop overlay while files are dragged over, and keeps a drop outside it from opening the file (CH-35)", async ({ page }) => {
  await open(page, "live");
  const zone = page.locator("[data-live-zone]");
  await zone.evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["x"], "audit.pdf", { type: "application/pdf" }));
    element.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.getByText("Drop files to attach")).toBeVisible();
  await expect(page.getByText("Images and PDFs supported (max 10MB)")).toBeVisible();
  const prevented = await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["x"], "audit.pdf", { type: "application/pdf" }));
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer });
    document.body.dispatchEvent(drop);
    return drop.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await expect(page.getByText("Drop files to attach")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Attached files" })).toHaveCount(0);
});
