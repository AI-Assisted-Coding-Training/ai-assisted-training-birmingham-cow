const { expect, test } = require("@playwright/test");
const { once } = require("node:events");
const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { join } = require("node:path");

const sitePath = "/planning-poker/";
const backend = /^wss:\/\/planning-poker-backend-ymq7\.onrender\.com\/ws\?/;
const deck = ["1", "2", "3", "5", "8", "13", "21", "?"];
const departureTimeout = 45_000; // Allow for the live backend's 30s heartbeat and 10s timeout.
let server;
let site;

test.beforeAll(async () => {
  const html = await readFile(join(__dirname, "..", "index.html"));
  server = createServer((request, response) => {
    if (request.url.split("?")[0] === sitePath) {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
    } else {
      response.writeHead(404).end();
    }
  });
  server.on("upgrade", (request, socket) => {
    if (request.url === "/full") {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    } else {
      socket.destroy();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  site = `http://127.0.0.1:${server.address().port}${sitePath}`;
});

test.afterAll(async () => {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

function cardButtons(page) {
  return page.getByRole("group", { name: "Fibonacci cards" }).getByRole("button");
}

function card(page, value) {
  return page.getByRole("group", { name: "Fibonacci cards" }).getByRole("button", { name: value, exact: true });
}

function roster(page) {
  return page.getByRole("region", { name: "Participants" }).getByRole("listitem");
}

function statuses(page) {
  return roster(page).locator(".cow-status");
}

async function selectBreed(form, breed) {
  await form.locator("summary").click();
  await form.getByRole("button", { name: breed, exact: true }).click();
}

async function enterField(page, url, name, action, breed = "Highland", code) {
  await page.goto(url);
  const form = page.locator(code ? "#join-form" : "#entry-form");
  if (code) await form.getByRole("textbox", { name: "Join code" }).fill(code);
  await form.getByRole("textbox", { name: "Your name" }).fill(name);
  await selectBreed(form, breed);
  await form.getByRole("button", { name: action }).click();
  await expect(page.getByRole("heading", { name: "Estimation field" })).toBeVisible({ timeout: 15_000 });
}

test("plays a private Fibonacci round across separate sessions, including a late joiner", async ({ page: host, context, browser }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const voterContext = await browser.newContext();
  const observerContext = await browser.newContext();
  const lateContext = await browser.newContext();
  try {
    await enterField(host, site, "Host", "Create field");
    const shareLink = await host.getByRole("textbox", { name: "Shareable field link" }).inputValue();
    const fieldName = await host.locator("#field-name-preview").textContent();
    expect(new URL(shareLink).pathname).toBe(sitePath);
    expect(new URL(shareLink).searchParams.get("room")).toMatch(
      new RegExp(`^${fieldName.toLowerCase().replace(" ", "-")}-[a-f0-9]{24}$`)
    );
    await host.getByRole("button", { name: "Copy link" }).click();
    await expect(host.getByText("Link copied.")).toBeVisible();
    expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(shareLink);
    const joinCode = new URL(shareLink).searchParams.get("room");
    await expect(host.getByRole("textbox", { name: "Field join code" })).toHaveValue(joinCode);
    await host.getByRole("button", { name: "Copy code" }).click();
    await expect(host.getByText("Code copied.")).toBeVisible();
    expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(joinCode);

    const voter = await voterContext.newPage();
    const observer = await observerContext.newPage();
    await enterField(voter, site, "Voter", "Join field", "Jersey", joinCode);
    await enterField(observer, shareLink, "Observer", "Join field", "Guernsey");
    const pages = [host, voter, observer];

    for (const [index, page] of pages.entries()) {
      await expect(page.locator("#field-fence").getByRole("heading")).toHaveText(fieldName);
      await expect(page).toHaveTitle(`${fieldName} | Udder Consensus`);
      const cows = roster(page);
      await expect(cows.locator(".cow-name")).toHaveText(["Host", "Voter", "Observer"]);
      await expect(cows.locator(".cow-art")).toHaveCount(3);
      expect(await visibleBreeds(page)).toEqual(["highland", "jersey", "guernsey"]);
      await expect(page.getByRole("button", { name: "Copy code" })).toHaveCount(index === 0 ? 1 : 0);
      await expect(page.getByText("You're the only one here. Check the code is right.")).toBeHidden();
      await expect(cows.locator(".cow-you:visible")).toHaveCount(1);
      await expect(cows.nth(index).locator(".cow-you")).toBeVisible();
      await expect(cows.nth(index)).toHaveClass(/is-self/);
      await expect(cows.locator(".cow-host:visible")).toHaveCount(1);
      await expect(cows.first().locator(".cow-host")).toBeVisible();
      await expect(statuses(page)).toHaveText(["Waiting", "Waiting", "Waiting"]);
      await expect(cardButtons(page)).toHaveText(deck);
      for (const action of ["Reveal", "Reset"]) {
        await expect(page.getByRole("button", { name: action, exact: true })).toHaveCount(index === 0 ? 1 : 0);
      }
    }

    await card(host, "2").click();
    await expect(card(host, "2")).toHaveAttribute("aria-pressed", "true");
    await card(host, "8").click();
    await expect(card(host, "2")).toHaveAttribute("aria-pressed", "false");
    await expect(card(host, "8")).toHaveAttribute("aria-pressed", "true");
    await card(voter, "?").click();
    await expect(card(voter, "?")).toHaveAttribute("aria-pressed", "true");

    for (const page of pages) {
      await expect(statuses(page)).toHaveText(["Voted", "Voted", "Waiting"]);
      expect(await visibleBreeds(page)).toEqual(["highland", "jersey", "guernsey"]);
      await expect(roster(page).locator(".cow-tag:visible")).toHaveText(["\u2713", "\u2713"]);
      await expect(page.locator("#agreed-estimate")).toBeHidden();
    }
    await expect(card(voter, "8")).toHaveAttribute("aria-pressed", "false");
    await expect(card(observer, "?")).toHaveAttribute("aria-pressed", "false");

    await host.getByRole("button", { name: "Reveal", exact: true }).click();
    for (const page of pages) {
      await expect(page.locator("#card-dock")).toBeHidden();
    }
    const late = await lateContext.newPage();
    await enterField(late, shareLink, "Late joiner", "Join field", "Friesian");
    pages.push(late);
    for (const page of pages) {
      await expect(page.locator("#card-dock")).toBeHidden();
      await expect(cardButtons(page)).toHaveCount(0);
      await expect(page.getByText("Votes are revealed. Wait for the host to reset the round.")).toBeVisible();
      await expect(statuses(page)).toHaveText(["8", "?", "No vote", "No vote"]);
      expect(await visibleBreeds(page)).toEqual(["highland", "jersey", "guernsey", "friesian"]);
      await expect(roster(page).locator(".cow-tag:visible")).toHaveText(["8", "?"]);
      await expect(page.locator("#agreed-estimate")).toBeVisible();
      await expect(page.locator("#estimate-value")).toHaveText("8");
      await expect(page.locator(".mown-lettering")).toBeVisible();
      await expect(page.locator(".mown-lettering")).toHaveText("8");
      await expect(page.getByRole("link", { name: "View round result" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Reset", exact: true })).toHaveCount(page === host ? 1 : 0);
    }

    const reset = host.getByRole("button", { name: "Reset", exact: true });
    await expect(reset).toBeEnabled();
    await reset.click();
    for (const page of pages) {
      await expect(statuses(page)).toHaveText(["Waiting", "Waiting", "Waiting", "Waiting"]);
      expect(await visibleBreeds(page)).toEqual(["highland", "jersey", "guernsey", "friesian"]);
      await expect(roster(page).locator(".cow-tag:visible")).toHaveCount(0);
      await expect(page.locator("#agreed-estimate")).toBeHidden();
      await expect(page.locator(".mown-lettering")).toBeHidden();
      await expect(page.locator("#card-dock")).toBeVisible();
      await expect(cardButtons(page)).toHaveText(deck);
      await expect(page.locator("#cards [aria-pressed=true]")).toHaveCount(0);
    }
    await card(late, "5").click();
    await expect(statuses(host).last()).toHaveText("Voted");
    await card(observer, "13").click();
    await expect(statuses(host).nth(2)).toHaveText("Voted");
    await observer.goto("about:blank");
    for (const page of [host, voter]) {
      await expect(roster(page)).toHaveCount(3, { timeout: departureTimeout });
      await expect(roster(page).filter({ hasText: "Observer" })).toHaveCount(0);
    }
  } finally {
    await Promise.all([voterContext.close(), observerContext.close(), lateContext.close()]);
  }
});

test("hands the host role to the earliest remaining participant without losing their votes", async ({ page: host, browser, context }) => {
  test.setTimeout(90_000);
  const daisyContext = await browser.newContext();
  const observerContext = await browser.newContext();
  const hostNotice = (page) => page.locator("#host-status");
  const hostBadges = (page) => roster(page).filter({ has: page.locator(".cow-host:visible") }).locator(".cow-name");
  try {
    await enterField(host, site, "Original host", "Create field");
    const shareLink = await host.getByRole("textbox", { name: "Shareable field link" }).inputValue();
    const daisy = await daisyContext.newPage();
    const observer = await observerContext.newPage();
    await enterField(daisy, shareLink, "Daisy", "Join field");
    await enterField(observer, shareLink, "Observer", "Join field");
    for (const page of [host, daisy, observer]) {
      await expect(roster(page)).toHaveCount(3);
      await expect(hostBadges(page)).toHaveText(["Original host"]);
      await expect(hostNotice(page)).toBeEmpty();
    }

    await card(host, "2").click();
    await card(daisy, "5").click();
    await card(observer, "8").click();
    await expect(statuses(observer)).toHaveText(["Voted", "Voted", "Voted"]);
    await host.close();

    const remaining = [daisy, observer];
    for (const page of remaining) {
      await expect(roster(page).locator(".cow-name")).toHaveText(["Daisy", "Observer"], { timeout: departureTimeout });
      await expect(hostBadges(page)).toHaveText(["Daisy"]);
      await expect(statuses(page)).toHaveText(["Voted", "Voted"]);
    }
    await expect(daisy.getByText("You are now the host", { exact: true })).toBeVisible();
    await expect(observer.getByText("Daisy is now the host", { exact: true })).toBeVisible();
    await expect(card(daisy, "5")).toHaveAttribute("aria-pressed", "true");
    await expect(card(observer, "8")).toHaveAttribute("aria-pressed", "true");
    const reveal = daisy.getByRole("button", { name: "Reveal", exact: true });
    const reset = daisy.getByRole("button", { name: "Reset", exact: true });
    for (const action of ["Reveal", "Reset"]) {
      await expect(observer.getByRole("button", { name: action, exact: true })).toHaveCount(0);
    }
    await expect(reveal).toBeVisible();
    await expect(reveal).toBeEnabled();
    await expect(reset).toBeVisible();
    await expect(reset).toBeEnabled();
    await reveal.click();
    for (const page of remaining) {
      await expect(statuses(page)).toHaveText(["5", "8"]);
    }
    await reset.click();
    for (const page of remaining) {
      await expect(statuses(page)).toHaveText(["Waiting", "Waiting"]);
      await expect(cardButtons(page)).toHaveText(deck);
      await expect(page.locator("#cards [aria-pressed=true]")).toHaveCount(0);
    }

    const returningHost = await context.newPage();
    await enterField(returningHost, shareLink, "Original host", "Join field");
    await expect(roster(returningHost).locator(".cow-name")).toHaveText(["Daisy", "Observer", "Original host"]);
    await expect(hostBadges(returningHost)).toHaveText(["Daisy"]);
    await expect(hostNotice(returningHost)).toBeEmpty();
    for (const action of ["Reveal", "Reset"]) {
      await expect(returningHost.getByRole("button", { name: action, exact: true })).toHaveCount(0);
    }
    await expect(hostBadges(daisy)).toHaveText(["Daisy"]);
  } finally {
    await Promise.all([daisyContext.close(), observerContext.close()]);
  }
});

test("keeps round feedback and the current host when a snapshot does not identify a host", async ({ page }) => {
  const users = [{ id: "original", name: "Original host", hasVoted: false }];
  const state = { type: "state", hostId: "original", revealed: false, votes: null, users };
  let socket;
  await page.routeWebSocket(backend, (route) => {
    socket = route;
    socket.send(JSON.stringify({ type: "welcome", userId: "original" }));
    socket.send(JSON.stringify(state));
  });
  await enterField(page, site, "Original host", "Create field");
  socket.send(JSON.stringify({ type: "error", message: "Rate limit exceeded" }));
  const error = page.getByText("Rate limit exceeded", { exact: true });
  await expect(error).toBeVisible();

  for (const hostId of [undefined, "unknown"]) {
    const warning = page.waitForEvent("console", {
      predicate: (message) => message.type() === "warning" &&
        message.text() === "The server hasn't confirmed who is hosting the field."
    });
    socket.send(JSON.stringify({ ...state, hostId }));
    await warning;
    await expect(error).toBeVisible();
    await expect(roster(page).first().locator(".cow-host")).toBeVisible();
    await expect(page.locator("#host-status")).toBeEmpty();
  }
});

test("generates and decodes contract-compatible IDs for every field name", async ({ page }) => {
  const cowWords = ["Udderly", "Bovine", "Moovelous", "Cowtastic", "Grazing", "Pasture", "Heifer", "Dairy"];
  const planningWords = ["Estimates", "Backlog", "Sprint", "Planning", "Stories", "Points", "Velocity", "Standup"];
  const expected = cowWords.flatMap((cowWord) => planningWords.map((word) => `${cowWord} ${word}`));
  await page.goto(site);
  const generated = await page.evaluate(() => fieldNames.map((name) => {
    const id = createRoomId(name);
    return { name, id, decoded: nameFromRoomId(id) };
  }));
  expect(generated.map(({ name }) => name).sort()).toEqual(expected.sort());
  for (const { name, id, decoded } of generated) {
    expect(id).toMatch(/^[a-z0-9]{4,32}(?:-[a-z0-9]{4,32})*$/);
    expect(id.length).toBeLessThanOrEqual(128);
    expect(decoded).toBe(name);
  }
});

test("shuffles the preview without connecting and gives same-name fields different links", async ({ page }) => {
  // Both visits start with Bovine Standup; the same random draw then shuffles to Moovelous Estimates.
  await page.addInitScript(() => { Math.random = () => 0.24; });
  const requestedRooms = [];
  await page.routeWebSocket(backend, (route) => {
    const params = new URL(route.url()).searchParams;
    requestedRooms.push(params.get("room"));
    route.send(JSON.stringify({ type: "welcome", userId: "host" }));
    route.send(JSON.stringify({
      type: "state", hostId: "host", revealed: false, votes: null,
      users: [{ id: "host", name: params.get("name"), hasVoted: false }]
    }));
  });
  const links = [];
  for (const host of ["First host", "Second host"]) {
    await page.goto(site);
    const preview = page.locator("#field-name-preview");
    const initialName = await preview.textContent();
    await page.getByRole("button", { name: "Shuffle" }).press("Space");
    await expect(preview).not.toHaveText(initialName);
    await expect(preview).toHaveText("Moovelous Estimates");
    expect(requestedRooms).toHaveLength(links.length);
    const form = page.getByRole("form", { name: "Create a field" });
    await form.getByRole("textbox", { name: "Your name" }).fill(host);
    await selectBreed(form, "Highland");
    await page.getByRole("button", { name: "Create field" }).click();
    await expect(page.locator("#field-fence").getByRole("heading")).toHaveText("Moovelous Estimates");
    await expect(page).toHaveTitle("Moovelous Estimates | Udder Consensus");
    const link = await page.getByRole("textbox", { name: "Shareable field link" }).inputValue();
    const room = new URL(link).searchParams.get("room");
    expect(room).toMatch(/^moovelous-estimates-[a-f0-9]{24}$/);
    expect(requestedRooms.at(-1)).toBe(room);
    links.push(link);
  }
  expect(links[0]).not.toBe(links[1]);

  const panel = page.locator("#field-fence").getByRole("heading");
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    await expect(panel).toBeInViewport({ ratio: 1 });
    expect(await panel.evaluate((element) => {
      const { bottom, left, right } = element.getBoundingClientRect();
      const { top } = document.querySelector("#participants").getBoundingClientRect();
      return left >= 0 && right <= innerWidth && bottom <= top &&
        element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight;
    })).toBe(true);
  }

  const legacyRoom = "0123456789abcdef0123456789abcdef";
  await enterField(page, `${site}?room=${legacyRoom}`, "Guest", "Join field");
  expect(requestedRooms.at(-1)).toBe(legacyRoom);
  await expect(page.getByRole("button", { name: "Shuffle" })).toBeHidden();
  await expect(page.locator("#field-fence")).toBeHidden();
  await expect(page).toHaveTitle("Udder Consensus | Planning poker");
});

test("fits 50 cows at desktop and phone widths without moving survivors during room updates", async ({ page }) => {
  const users = Array.from({ length: 50 }, (_, index) => ({
    id: `cow-${index}`,
    name: index === 0 ? "\u754c".repeat(32) : index === 2 ? "\u68ee".repeat(32) : index === 49 ? "W".repeat(32) : `Cow ${index}`,
    hasVoted: false
  }));
  let socket;
  const update = (roster, votes = null) => socket.send(JSON.stringify({
    type: "state", hostId: users[0].id, revealed: votes !== null, votes, users: roster
  }));
  await page.routeWebSocket(backend, (route) => {
    socket = route;
    socket.send(JSON.stringify({ type: "welcome", userId: users[0].id }));
    update(users.slice(0, 1));
  });
  await enterField(page, site, users[0].name.slice(0, 20), "Create field");

  const cows = roster(page);
  const positions = () => cows.evaluateAll((tiles) => Object.fromEntries(tiles.map((tile) => {
    const { x, y, width, height } = tile.getBoundingClientRect();
    return [tile.querySelector(".cow-name").textContent, { x, y, width, height }];
  })));
  const verifyVisibleContents = async () => {
    const overflow = await cows.evaluateAll((tiles) => tiles.flatMap((tile) => {
      const bounds = tile.getBoundingClientRect();
      const content = [...tile.querySelectorAll(".cow-art, .cow-tag, .cow-name, .cow-status, .cow-badge")]
        .filter((element) => !element.hidden);
      return content.flatMap((element) => {
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return left < bounds.left || right > bounds.right || top < bounds.top || bottom > bounds.bottom
          || (element.matches(".cow-name") && element.scrollHeight > element.clientHeight)
          ? [{ name: tile.querySelector(".cow-name").textContent, part: element.getAttribute("class") }]
          : [];
      });
    }));
    expect(overflow).toEqual([]);
  };
  for (const width of [320, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    await verifyVisibleContents();
  }
  const original = await positions();
  update(users);
  await expect(cows).toHaveCount(50);
  const full = await positions();
  for (const [name, position] of Object.entries(original)) {
    expect(full[name]).toEqual(position);
  }

  const remaining = users.filter((_, index) => index !== 1);
  update(remaining);
  await expect(cows).toHaveCount(49);
  const afterDeparture = await positions();
  for (const { name } of remaining) {
    expect(afterDeparture[name]).toEqual(full[name]);
  }

  const replacement = { id: "replacement", name: "New cow", hasVoted: false };
  update([...remaining, replacement]);
  await expect(cows).toHaveCount(50);
  expect(await positions()).toEqual({ ...afterDeparture, [replacement.name]: full[users[1].name] });
  update([...remaining.map((user) => ({ ...user, hasVoted: true })), replacement]);
  await expect(statuses(page).filter({ hasText: "Voted" })).toHaveCount(49);
  expect(await positions()).toEqual({ ...afterDeparture, [replacement.name]: full[users[1].name] });

  for (const width of [1280, 436, 425, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    const field = page.getByRole("region", { name: "Estimation field" });
    const scroller = field.locator(".meadow-scroll");
    await scroller.evaluate((element) => { element.scrollTop = 0; });
    expect(await field.boundingBox()).toEqual({ x: 0, y: 0, width, height: 720 });
    const boxes = Object.values(await positions());
    const pasture = await page.locator("#participants").boundingBox();
    for (const [index, a] of boxes.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(pasture.x);
      expect(a.x + a.width).toBeLessThanOrEqual(pasture.x + pasture.width);
      for (const b of boxes.slice(index + 1)) {
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x ||
          a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await verifyVisibleContents();
    const cards = () => cardButtons(page).evaluateAll((buttons) => buttons.map((button) => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      return { left, right, top, bottom };
    }));
    const docked = await cards();
    expect(docked).toHaveLength(8);
    for (const [index, box] of docked.entries()) {
      expect(box.top).toBe(docked[0].top);
      expect(box.bottom).toBeGreaterThan(700);
      expect(box.bottom).toBeLessThanOrEqual(720);
      expect(box.left).toBeGreaterThanOrEqual(index ? docked[index - 1].right : 0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    await cows.last().scrollIntoViewIfNeeded();
    await expect(cows.last()).toBeInViewport();
    expect(await scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await cards()).toEqual(docked);
    const last = cows.last();
    const art = await last.locator(".cow-art").boundingBox();
    const name = await last.locator(".cow-name").boundingBox();
    const status = await last.locator(".cow-status").boundingBox();
    const tile = await last.boundingBox();
    expect(art.y + art.height).toBeLessThan(name.y);
    expect(name.y + name.height).toBeLessThan(status.y);
    expect(status.y + status.height).toBeLessThan(tile.y + tile.height);
    expect(await last.locator(".cow-name").evaluate((label) => label.scrollHeight <= label.clientHeight)).toBe(true);
    update([...remaining, replacement], { [users[0].id]: "21", [users[2].id]: "?" });
    await expect(cows.first().locator(".cow-status")).toHaveText("21");
    await verifyVisibleContents();
    update([...remaining.map((user) => ({ ...user, hasVoted: true })), replacement]);
    await expect(cows.first().locator(".cow-status")).toHaveText("Voted");
  }

  const tail = cows.first().locator(".cow-tail");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(() => tail.evaluate((element) => element.getAnimations()[0]?.playState)).toBe("running");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => tail.evaluate((element) => element.getAnimations().length)).toBe(0);
});

test("chooses the most common deck vote, ignoring uncertainty and breaking ties by deck order", async ({ page }) => {
  await page.goto(site);
  const results = await page.evaluate(() => {
    const sizes = ["XS", "S", "M", "L", "XL", "?"];
    return [
      agreedVote(["3", "21", "3"], deck),
      agreedVote(["21", "3"], deck),
      agreedVote(["XL", "S", "M"], sizes),
      agreedVote(["?", "5", "?", null], deck),
      agreedVote([], deck),
      agreedVote(["?", "?"], deck)
    ];
  });
  expect(results).toEqual(["3", "21", "XL", "5", "", ""]);
});

test("keeps the deck keyboard-accessible and renders a reveal-only numeric estimate without fetching artwork", async ({ page }) => {
  const users = ["Alex", "Blair", "Casey", "Drew"].map((name, index) => ({ id: `u${index}`, name }));
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  let connection;
  const update = (votes) => connection.send(JSON.stringify({
    type: "state",
    hostId: users[0].id,
    revealed: votes !== null,
    votes,
    users: users.map((user) => ({ ...user, hasVoted: Boolean(votes?.[user.id]) }))
  }));
  await page.routeWebSocket(backend, (route) => {
    connection = route;
    route.send(JSON.stringify({ type: "welcome", userId: users[0].id }));
    update(null);
  });
  await enterField(page, site, users[0].name, "Create field");
  await page.locator(".meadow-scroll").focus();
  await page.keyboard.press("Tab");
  const first = card(page, "1");
  await expect(first).toBeFocused();
  expect(await first.evaluate((button) => button.matches(":focus-visible"))).toBe(true);
  await page.keyboard.press("Space");
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(first).toHaveCSS("border-bottom-width", "2px");

  const estimate = page.locator("#agreed-estimate");
  const lettering = page.locator(".mown-lettering");
  const mower = page.locator(".lawnmower");
  const resultLink = page.getByRole("link", { name: "View round result" });
  await expect(estimate).toBeHidden();
  await expect(resultLink).toBeHidden();
  for (const [votes, result] of [
    [{ u0: "3", u1: "3", u2: "21", u3: "?" }, "3"],
    [{ u0: "3", u1: "21" }, "21"],
    [{ u0: "?" }, null],
    [{}, null]
  ]) {
    update(votes);
    await expect(estimate).toBeVisible();
    if (result === null) {
      await expect(estimate).toHaveText("No agreed estimate");
      await expect(estimate.locator("strong")).toBeHidden();
      await expect(lettering).toBeHidden();
      await expect(mower).toBeHidden();
    } else {
      await expect(estimate.locator("strong")).toHaveText(result);
      await expect(lettering).toHaveText(result);
    }
    await expect(page.locator("#card-dock")).toBeHidden();
  }
  await resultLink.focus();
  await page.keyboard.press("Enter");
  await expect(estimate).toBeFocused();
  update(null);
  await expect(estimate).toBeHidden();
  await expect(resultLink).toBeHidden();
  await expect(first).toBeEnabled();
  expect(requests.filter((url) => !url.startsWith("data:"))).toEqual([site]);
});

for (const reducedMotion of ["no-preference", "reduce"]) {
  test(`mows the foreground and clears it on reset with ${reducedMotion} motion`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    let connection;
    const host = { id: "host", name: "Host", hasVoted: true };
    const update = (revealed, users = [host]) => connection.send(JSON.stringify({
      type: "state", hostId: host.id, users, revealed, votes: revealed ? { host: "21" } : null
    }));
    await page.routeWebSocket(backend, (route) => {
      connection = route;
      route.onMessage((data) => {
        const { type } = JSON.parse(data);
        if (type === "reveal") update(true);
        if (type === "reset") update(false, [{ ...host, hasVoted: false }]);
      });
      route.send(JSON.stringify({ type: "welcome", userId: host.id }));
      update(false);
    });
    await enterField(page, site, "Host", "Create field");

    const estimate = page.locator("#agreed-estimate");
    const grass = page.locator(".mown-grass");
    const lettering = grass.locator(".mown-lettering");
    const mower = grass.locator(".lawnmower");
    const reveal = page.getByRole("button", { name: "Reveal", exact: true });
    const reset = page.getByRole("button", { name: "Reset", exact: true });
    await expect(grass).toBeHidden();
    await reveal.click();
    await expect(lettering).toBeVisible();
    await expect(lettering).toHaveText("21");
    const grassBounds = await grass.boundingBox();
    const herdBounds = await page.locator("#participants").boundingBox();
    expect(grassBounds.y).toBeGreaterThanOrEqual(herdBounds.y + herdBounds.height);

    if (reducedMotion === "reduce") {
      await expect(mower).toBeHidden();
      expect(await grass.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    } else {
      const sweep = await grass.evaluate((el) => {
        const mower = el.querySelector(".lawnmower");
        const lettering = el.querySelector(".mown-lettering");
        const mowerMotion = mower.getAnimations().find((animation) => animation.animationName === "mow-across");
        const letterMotion = lettering.getAnimations().find((animation) => animation.animationName === "mow-lettering");
        function sample(progress) {
          for (const animation of [mowerMotion, letterMotion]) {
            animation.currentTime = animation.effect.getTiming().duration * progress;
          }
          return {
            mowerX: mower.getBoundingClientRect().x,
            visibility: getComputedStyle(mower).visibility,
            letteringClip: getComputedStyle(lettering).clipPath
          };
        }
        return [sample(0.25), sample(0.75)];
      });
      expect(sweep[0].visibility).toBe("visible");
      expect(sweep[1].mowerX - sweep[0].mowerX).toBeGreaterThan(grassBounds.width / 2);
      expect(sweep.map(({ letteringClip }) => letteringClip)).toEqual(["inset(0px 75% 0px 0px)", "inset(0px 25% 0px 0px)"]);
      await expect(mower).toBeHidden();
      update(true, [host, { id: "late", name: "Late joiner", hasVoted: false }]);
      await expect(roster(page)).toHaveCount(2);
      expect(await mower.evaluate((el) => el.getAnimations().length)).toBe(0);
    }

    await reset.click();
    await expect(estimate).toBeHidden();
    const regrowth = await grass.evaluate((el) =>
      el.getAnimations().some((animation) => animation.transitionProperty === "opacity")
    );
    expect(regrowth).toBe(reducedMotion === "no-preference");
    if (reducedMotion === "reduce") await expect(grass).toHaveCSS("display", "none");
    await expect(grass).toBeHidden();
    await expect(card(page, "21")).toBeEnabled();

    if (reducedMotion === "no-preference") {
      await reveal.click();
      await expect(lettering).toBeVisible();
      const interruptedClip = await lettering.evaluate(async (el) => {
        const [motion] = el.getAnimations();
        motion.pause();
        motion.currentTime = motion.effect.getTiming().duration * 0.1;
        await motion.ready;
        return getComputedStyle(el).clipPath;
      });
      expect(interruptedClip).toBe("inset(0px 90% 0px 0px)");
      await reset.click();
      await expect(estimate).toBeHidden();
      const fadingClips = await grass.evaluate(async (el) => {
        const clip = () => getComputedStyle(el.querySelector(".mown-lettering")).clipPath;
        const fade = el.getAnimations().find((animation) => animation.transitionProperty === "opacity");
        fade.pause();
        await fade.ready;
        return [0, 0.5, 0.99].map((progress) => {
          fade.currentTime = fade.effect.getTiming().duration * progress;
          return clip();
        });
      });
      expect(fadingClips).toEqual([interruptedClip, interruptedClip, interruptedClip]);
      await expect(grass).toBeHidden();
    }
  });
}

for (const { role, width } of [{ role: "host", width: 1280 }, { role: "participant", width: 390 }]) {
  test(`reclaims the card dock and preserves keyboard navigation for the ${role} at ${width}px`, async ({ page }) => {
    const height = 720;
    await page.setViewportSize({ width, height });
    const isHost = role === "host";
    const users = [{ id: "host", name: "Host", hasVoted: true }, { id: "guest", name: "Guest", hasVoted: false }];
    let connection;
    const update = (revealed) => connection.send(JSON.stringify({
      type: "state", hostId: "host", users, revealed, votes: revealed ? { host: "8" } : null
    }));
    await page.routeWebSocket(backend, (route) => {
      connection = route;
      route.send(JSON.stringify({ type: "welcome", userId: isHost ? "host" : "guest" }));
      update(false);
    });
    await enterField(page, `${site}?room=layout-test`, isHost ? "Host" : "Guest", "Join field");

    const meadow = page.getByRole("region", { name: "Participants" });
    const scroller = meadow.locator(".meadow-scroll");
    const dock = page.locator("#card-dock");
    const fieldBottom = () => meadow.evaluate((element) => element.getBoundingClientRect().bottom);
    expect(await fieldBottom()).toBeLessThan(height);
    await expect(dock).toBeVisible();

    await scroller.focus();
    await page.keyboard.press("Tab");
    await expect(card(page, "1")).toBeFocused();
    update(true);
    const result = page.getByRole("link", { name: "View round result" });
    await expect(result).toBeFocused();
    await expect(dock).toBeHidden();
    expect(await fieldBottom()).toBe(height);
    await page.keyboard.press("Tab");
    await expect(meadow.getByRole("button", { name: "Sound off", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(scroller).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dock.locator(":focus")).toHaveCount(0);
    if (isHost) {
      await result.focus();
      await page.keyboard.press("Shift+Tab");
      await expect(page.getByRole("button", { name: "Reset", exact: true })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(result).toBeFocused();
    }
    await expect(cardButtons(page)).toHaveCount(0);
  });
}

async function mockSoundField(page, userId, messages = []) {
  const users = ["Alex", "Blair"].map((name) => ({ id: name, name, hasVoted: false }));
  let connection;
  await page.routeWebSocket(backend, (route) => {
    connection = route;
    route.onMessage((message) => messages.push(message));
    route.send(JSON.stringify({ type: "welcome", userId }));
    route.send(JSON.stringify({ type: "state", hostId: "Alex", revealed: false, votes: null, users }));
  });
  return () => connection.close({ code: 1001, reason: "server_shutdown" });
}

async function trackFieldAudio(page) {
  await page.clock.install();
  await page.addInitScript(() => {
    const calls = window.fieldAudio = { contexts: 0, closed: 0, starts: [], stops: [], gains: [] };
    let context;
    Object.defineProperty(calls, "state", { enumerable: true, get: () => context?.state });
    window.setFieldAudioSuspended = async (suspended) => {
      const stateChanged = new Promise((resolve) => context.addEventListener("statechange", resolve, { once: true }));
      await (suspended ? context.suspend() : context.resume());
      await stateChanged;
    };
    window.AudioContext = class extends window.AudioContext {
      constructor() {
        super();
        context = this;
        calls.contexts++;
      }

      close() {
        calls.closed++;
        return super.close();
      }

      createOscillator() {
        const voice = super.createOscillator();
        const start = voice.start.bind(voice);
        const stop = voice.stop.bind(voice);
        voice.start = (time) => { calls.starts.push(time); start(time); };
        voice.stop = (time) => { calls.stops.push(time ?? null); stop(time); };
        return voice;
      }

      createGain() {
        const node = super.createGain();
        const ramp = node.gain.linearRampToValueAtTime.bind(node.gain);
        node.gain.linearRampToValueAtTime = (value, time) => {
          calls.gains.push(value);
          return ramp(value, time);
        };
        return node;
      }
    };
  });
  return () => page.evaluate(() => window.fieldAudio);
}

test("keeps background sound local, schedules it at varying intervals and stops it immediately", async ({ page, browser }) => {
  const guest = await browser.newPage({ viewport: { width: 375, height: 667 } });
  try {
    const messages = [];
    const hostAudio = await trackFieldAudio(page);
    const guestAudio = await trackFieldAudio(guest);
    const disconnect = await mockSoundField(page, "Alex", messages);
    await mockSoundField(guest, "Blair", messages);
    const url = `${site}?room=sound-test`;
    await Promise.all([
      enterField(page, url, "Alex", "Join field"),
      enterField(guest, url, "Blair", "Join field")
    ]);

    for (const client of [page, guest]) {
      const field = client.getByRole("region", { name: "Participants" });
      const button = field.getByRole("button", { name: "Sound off", exact: true });
      await expect(button).toBeInViewport();
      await expect(button.locator(".sound-muted")).toBeVisible();
      const [area, control] = await Promise.all([field.boundingBox(), button.boundingBox()]);
      expect(area.x + area.width - (control.x + control.width)).toBeLessThan(30);
      expect(control.y - area.y).toBeLessThan(50);
    }

    await page.clock.fastForward(21_000);
    expect(await hostAudio()).toMatchObject({ contexts: 0, starts: [] });
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 100)));
    await page.evaluate(() => {
      const draws = [0, 0, 0.9999, 0.9999, 0.5];
      Math.random = () => draws.shift() ?? 0;
    });
    const off = page.getByRole("button", { name: "Sound off", exact: true });
    const on = page.getByRole("button", { name: "Sound on", exact: true });
    await off.focus();
    await page.keyboard.press("Space");
    await expect(on).toBeFocused();
    await expect(on.locator(".sound-waves")).toBeVisible();
    await expect.poll(async () => (await hostAudio()).state).toBe("running");

    const field = page.getByRole("region", { name: "Participants" });
    await page.clock.runFor(9_999);
    expect((await hostAudio()).starts).toHaveLength(0);
    await page.clock.runFor(1);
    expect((await hostAudio()).starts).toHaveLength(1);
    await expect(field.locator(".cow-mouth-open:visible")).toHaveCount(1);
    await expect(field.getByRole("button", { name: "Moo: Alex" }).locator(".cow-mouth-open")).toBeVisible();
    await expect(guest.locator(".cow-mouth-open:visible")).toHaveCount(0);
    await page.clock.runFor(19_998);
    expect((await hostAudio()).starts).toHaveLength(1);
    await page.clock.runFor(1);
    const playing = await hostAudio();
    expect(playing.starts).toHaveLength(2);
    expect(playing.gains.slice(0, 3)).toEqual(playing.gains.slice(3));
    expect(Math.max(...playing.gains)).toBeGreaterThan(0);
    expect(Math.max(...playing.gains)).toBeLessThan(0.09);
    await expect(field.getByRole("button", { name: "Moo: Blair" }).locator(".cow-mouth-open")).toBeVisible();

    await on.click();
    await expect(off).toBeVisible();
    await expect(field.locator(".cow-mouth-open:visible")).toHaveCount(0);
    expect(await hostAudio()).toMatchObject({ closed: 1, stops: [...playing.stops, null] });
    await page.clock.fastForward(21_000);
    expect((await hostAudio()).starts).toHaveLength(2);
    await expect(guest.getByRole("button", { name: "Sound off", exact: true })).toBeVisible();
    await guest.clock.fastForward(21_000);
    expect(await guestAudio()).toMatchObject({ contexts: 0, starts: [] });
    expect(messages).toEqual([]);

    await off.click();
    await expect(on).toBeVisible();
    await expect.poll(async () => (await hostAudio()).state).toBe("running");
    const alex = field.getByRole("button", { name: "Moo: Alex" });
    await alex.click();
    const departing = await hostAudio();
    expect(departing.starts).toHaveLength(3);
    await disconnect();
    await expect(page.getByRole("heading", { name: "Connection lost" })).toBeVisible();
    await expect(page.locator(".cow-tile.is-mooing")).toHaveCount(0);
    await page.clock.fastForward(21_000);
    expect(await hostAudio()).toMatchObject({ closed: 2, starts: departing.starts, stops: [...departing.stops, null] });
  } finally {
    await guest.close();
  }
});

test("moos from the clicked or keyboard-selected cow only when the field is unmuted", async ({ page }) => {
  const readAudio = await trackFieldAudio(page);
  await mockSoundField(page, "Alex");
  await enterField(page, `${site}?room=sound-test`, "Alex", "Join field");
  const alex = page.getByRole("button", { name: "Moo: Alex" });
  const blair = page.getByRole("button", { name: "Moo: Blair" });
  const mouth = (cow) => cow.locator(".cow-mouth-open");
  await expect(alex).toBeDisabled();
  await alex.click({ force: true });
  expect(await readAudio()).toMatchObject({ contexts: 0, starts: [] });
  await expect(mouth(alex)).toBeHidden();

  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 100)));
  await page.evaluate(() => { Math.random = () => 0; });
  await page.getByRole("button", { name: "Sound off" }).click();
  await expect.poll(async () => (await readAudio()).state).toBe("running");
  await page.clock.runFor(5_000);
  await alex.click();
  await expect(mouth(alex)).toBeVisible();
  await blair.focus();
  await page.keyboard.press("Enter");
  await expect(mouth(alex)).toBeHidden();
  await expect(mouth(blair)).toBeVisible();
  const playing = await readAudio();
  expect(playing.starts).toHaveLength(2);
  expect(playing.stops).toEqual([expect.any(Number), null, expect.any(Number)]);
  await expect(mouth(blair)).toBeHidden();

  await page.clock.runFor(9_999);
  expect((await readAudio()).starts).toHaveLength(2);
  await page.clock.runFor(1);
  const background = await readAudio();
  expect(background.starts).toHaveLength(3);
  expect(background.gains).toEqual([...playing.gains, ...playing.gains.slice(0, 3)]);
});

test("restores both saved sound settings and cancels pending audio on mute or page exit", async ({ page }) => {
  const readAudio = await trackFieldAudio(page);
  await mockSoundField(page, "Alex");
  const joinSoundField = () => enterField(page, `${site}?room=sound-test`, "Alex", "Join field");
  const off = page.getByRole("button", { name: "Sound off", exact: true });
  const on = page.getByRole("button", { name: "Sound on", exact: true });

  await joinSoundField();
  await off.click();
  await expect(on).toBeVisible();
  await expect.poll(async () => (await readAudio()).state).toBe("running");
  const alex = page.getByRole("button", { name: "Moo: Alex" });
  await alex.click();
  const mouth = alex.locator(".cow-mouth-open");
  await expect(mouth).toBeVisible();
  const departure = await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    return { audio: window.fieldAudio, mooing: Boolean(document.querySelector(".cow-tile.is-mooing")) };
  });
  expect(departure.mooing).toBe(false);
  expect(departure.audio).toMatchObject({
    contexts: 1, closed: 1, starts: [expect.any(Number)], stops: [expect.any(Number), null]
  });
  await expect(page.getByRole("heading", { name: "Connection lost" })).toBeVisible();
  await page.clock.fastForward(21_000);
  expect((await readAudio()).starts).toEqual(departure.audio.starts);

  await joinSoundField();
  await expect(on).toBeVisible();
  await expect.poll(async () => (await readAudio()).state).toBe("running");
  await page.clock.fastForward(21_000);
  expect((await readAudio()).starts).toHaveLength(1);

  await on.click();
  await off.click();
  await on.click();
  await page.clock.fastForward(21_000);
  expect(await readAudio()).toMatchObject({ contexts: 2, closed: 2, starts: [expect.any(Number)] });

  await joinSoundField();
  await expect(off).toBeVisible();
  await page.clock.fastForward(21_000);
  expect(await readAudio()).toMatchObject({ contexts: 0, starts: [] });
});

test("closes the cow's mouth when interrupted and reschedules moos when browser audio resumes", async ({ page }) => {
  const readAudio = await trackFieldAudio(page);
  await mockSoundField(page, "Alex");
  await enterField(page, `${site}?room=sound-test`, "Alex", "Join field");
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 100)));
  await page.evaluate(() => { Math.random = () => 0; });
  await page.getByRole("button", { name: "Sound off" }).click();
  await expect.poll(async () => (await readAudio()).state).toBe("running");
  const cow = page.getByRole("button", { name: "Moo: Alex" });
  await cow.click();
  await expect(cow.locator(".cow-mouth-open")).toBeVisible();
  await page.evaluate(() => window.setFieldAudioSuspended(true));
  await expect(cow.locator(".cow-mouth-open")).toBeHidden();
  expect((await readAudio()).stops).toEqual([expect.any(Number), null]);
  await page.clock.runFor(10_000);
  expect((await readAudio()).starts).toHaveLength(1);

  await page.evaluate(() => window.setFieldAudioSuspended(false));
  await page.clock.runFor(9_999);
  expect((await readAudio()).starts).toHaveLength(1);
  await page.clock.runFor(1);
  expect((await readAudio()).starts).toHaveLength(2);
});

const breedUsers = ["Alex", "Blair", "Casey", "Drew", "Ellis"].map((name, index) => ({
  id: `participant-${index}`, name, hasVoted: false
}));

async function openBreedField(page, draws) {
  await page.addInitScript((values) => {
    const random = Math.random;
    Math.random = () => values.shift() ?? random();
  }, draws);
  let socket;
  const update = (users, votes = null) => socket.send(JSON.stringify({
    type: "state", hostId: breedUsers[0].id, revealed: votes !== null, votes,
    users: users.map((user) => user.id === breedUsers[1].id ? { ...user, name: `${user.name}^unknown^jersey` } : user)
  }));
  await page.routeWebSocket(backend, (route) => {
    socket = route;
    socket.send(JSON.stringify({ type: "welcome", userId: breedUsers[0].id }));
    update(breedUsers);
  });
  await enterField(page, `${site}?room=breed-test`, breedUsers[0].name, "Join field");
  return update;
}

function visibleBreeds(page) {
  return roster(page).evaluateAll((tiles) => tiles.map((tile) => tile.dataset.breed));
}

test("draws breeds independently per screen and allows repeat breeds without showing breed names", async ({ browser }) => {
  const choices = [
    [0, "highland"], [0.25, "jersey"], [0.5, "guernsey"], [0.999, "friesian"]
  ];
  for (const [index, first] of choices.entries()) {
    const order = [...choices.slice(index), ...choices.slice(0, index), first];
    const page = await browser.newPage({ reducedMotion: "no-preference" });
    try {
      await openBreedField(page, order.map(([draw]) => draw));
      const cows = roster(page);
      await expect(cows).toHaveCount(breedUsers.length);
      expect(await visibleBreeds(page)).toEqual(order.map(([, breed]) => breed));
      await expect(cows.locator(".cow-name")).toHaveText(breedUsers.map(({ name }) => name));
      await expect(cows.nth(1).getByRole("button", { name: "Moo: Blair", exact: true })).toHaveCount(1);
      const field = page.getByRole("region", { name: "Participants" });
      const breedName = /highland|jersey|guernsey|friesian/i;
      await expect(field).not.toContainText(breedName);
      expect(await field.ariaSnapshot()).not.toMatch(breedName);
      const self = cows.first();
      await expect(self).toHaveClass(/is-self/);
      await expect(self.locator(".cow-you")).toBeVisible();
      await expect(self.locator(".cow-host")).toBeVisible();
      const tail = self.locator(".cow-tail");
      await expect.poll(() => tail.evaluate((element) => element.getAnimations()[0]?.playState)).toBe("running");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect.poll(() => tail.evaluate((element) => element.getAnimations().length)).toBe(0);
    } finally {
      await page.close();
    }
  }
});

test("keeps a cow's breed through round updates and draws again after departure", async ({ page }) => {
  const update = await openBreedField(page, [0.1, 0.3, 0.6, 0.9, 0.3, 0.9]);
  const initial = ["highland", "jersey", "guernsey", "friesian", "jersey"];
  await expect(roster(page)).toHaveCount(5);
  expect(await visibleBreeds(page)).toEqual(initial);

  const voted = breedUsers.map((user, index) => ({ ...user, hasVoted: index === 1 }));
  update(voted);
  await expect(statuses(page)).toHaveText(["Waiting", "Voted", "Waiting", "Waiting", "Waiting"]);
  expect(await visibleBreeds(page)).toEqual(initial);

  update(voted, { [breedUsers[1].id]: "5" });
  await expect(statuses(page)).toHaveText(["No vote", "5", "No vote", "No vote", "No vote"]);
  expect(await visibleBreeds(page)).toEqual(initial);

  update(breedUsers);
  await expect(statuses(page)).toHaveText(Array(5).fill("Waiting"));
  expect(await visibleBreeds(page)).toEqual(initial);

  const remaining = breedUsers.filter((_, index) => index !== 1);
  update(remaining);
  await expect(roster(page).locator(".cow-name")).toHaveText(remaining.map(({ name }) => name));
  expect(await visibleBreeds(page)).toEqual(["highland", "guernsey", "friesian", "jersey"]);

  update(breedUsers);
  await expect(roster(page).locator(".cow-name")).toHaveText(breedUsers.map(({ name }) => name));
  expect(await visibleBreeds(page)).toEqual(["highland", "friesian", "guernsey", "friesian", "jersey"]);
});

async function mockEntry(page, onConnection) {
  await page.routeWebSocket(backend, (route) => {
    const params = new URL(route.url()).searchParams;
    onConnection(params, route);
    route.send(JSON.stringify({ type: "welcome", userId: "self" }));
    route.send(JSON.stringify({
      type: "state", hostId: "self", revealed: false, votes: null,
      users: [{ id: "self", name: params.get("name"), hasVoted: false }]
    }));
  });
}

test("validates and tidies join codes before opening a socket", async ({ page }) => {
  const rooms = [];
  await mockEntry(page, (params) => rooms.push(params.get("room")));
  await page.goto(site);
  await expect(page.getByRole("heading", { name: "Better estimates. Moo'd together." })).toBeVisible();
  await expect(page.getByRole("form", { name: "Create a field" })).toBeVisible();
  const form = page.getByRole("form", { name: "Join a field" });
  const code = form.getByRole("textbox", { name: "Join code" });
  await expect(form.getByRole("textbox", { name: "Your name" })).toBeVisible();
  const atLimit = ["a".repeat(32), "b".repeat(32), "c".repeat(32), "d".repeat(29)].join("-");
  for (const invalid of ["", "abc", "a".repeat(33), "test--room", "test_room", `${atLimit}d`, `${site}?other=test-room`]) {
    await code.fill(invalid);
    await form.getByRole("button", { name: "Join field" }).click();
    await expect(form.getByRole("status")).toContainText("That join code doesn't look right.");
    await expect(code).toHaveAttribute("aria-invalid", "true");
  }
  expect(rooms).toEqual([]);
  for (const [value, expected] of [
    ["TEST-ROOM", "test-room"],
    ["  TEST   ROOM  ", "test-room"],
    [` ${site}?room=TEST%20ROOM#ignored `, "test-room"],
    [atLimit, atLimit]
  ]) {
    await enterField(page, site, "Guest", "Join field", "Highland", value);
    expect(rooms.at(-1)).toBe(expected);
    await page.getByRole("button", { name: "Back to start" }).click();
    await expect(code).toHaveValue(expected);
  }
  expect(rooms).toHaveLength(4);
});

for (const mode of ["create", "code", "link"]) {
  test(`applies the same name and illustrated breed rules when entering by ${mode}`, async ({ page, context }) => {
    const names = [];
    await mockEntry(page, (params) => names.push(params.get("name")));
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: mode === "code" ? 320 : 1280, height: 720 });
    const room = "test-room";
    const url = mode === "link" ? `${site}?room=${room}` : site;
    const form = page.locator(mode === "code" ? "#join-form" : "#entry-form");
    const submit = form.getByRole("button", { name: mode === "create" ? "Create field" : "Join field" });
    const name = form.getByRole("textbox", { name: "Your name" });
    const summary = form.locator("summary");
    const open = async () => {
      await page.goto(url);
      if (mode === "code") await form.getByRole("textbox", { name: "Join code" }).fill(room);
    };

    await open();
    for (const invalid of ["", "   ", "a".repeat(21), `${"a".repeat(20)}\u{20BB7}`, "typed^name", "pasted^name"]) {
      await name.fill("");
      if (invalid.startsWith("typed")) await name.pressSequentially(invalid);
      else if (invalid.startsWith("pasted")) {
        await page.evaluate((text) => navigator.clipboard.writeText(text), invalid);
        await name.press(process.platform === "darwin" ? "Meta+v" : "Control+v");
        await expect(name).toHaveValue(invalid);
      } else await name.fill(invalid);
      await submit.click();
      await expect(form.getByRole("status")).toHaveText("Please enter a name between 1 and 20 characters without ^.");
      await expect(name).toBeFocused();
    }
    await name.fill("Valid");
    await submit.click();
    await expect(form.getByRole("status")).toHaveText("Please choose a cow breed.");
    await expect(summary).toBeFocused();
    expect(names).toEqual([]);

    const breeds = ["Highland", "Jersey", "Guernsey", "Friesian"];
    await summary.press("Space");
    for (const breed of breeds) {
      const option = form.getByRole("button", { name: breed, exact: true });
      await expect(option.locator(`svg [data-variant="${breed.toLowerCase()}"]`).first()).toBeVisible();
    }
    await page.keyboard.press("Tab");
    const firstOption = form.getByRole("button", { name: "Highland", exact: true });
    await expect(firstOption).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(summary).toBeFocused();
    await expect(firstOption).toBeHidden();

    for (const [index, breed] of breeds.entries()) {
      if (index) await open();
      const valid = index === 0 ? "a".repeat(17) + "\u{20BB7}".repeat(3) : index % 2 ? "a".repeat(20) : "A";
      if (index === 0) {
        await summary.press("Space");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Space");
        await name.fill("a".repeat(16) + "\u{20BB7}".repeat(4));
        await submit.click();
        await expect(form.getByRole("status")).toHaveText("That name is too long to use with this cow breed. Try a shorter name.");
        await expect(name).toBeFocused();
        expect(names).toEqual([]);
      } else {
        await selectBreed(form, breed);
      }
      await name.fill(` ${valid} `);
      await expect(summary).toHaveText(`Cow breed: ${breed}`);
      await submit.click();
      await expect(roster(page).first()).toHaveAttribute("data-breed", breed.toLowerCase());
      await expect(roster(page).locator(".cow-name")).toHaveText(valid);
      await expect(roster(page).getByRole("button", { name: `Moo: ${valid}`, exact: true })).toHaveCount(1);
      expect(names.at(-1)).toBe(`${valid}^${breed.toLowerCase()}`);
    }
    expect(names).toHaveLength(breeds.length);
  });
}

test("warns only a solo code-joining host and leaves the socket on return to start", async ({ page }) => {
  const soloRoom = "solo-room";
  let connection;
  let closed = false;
  await mockEntry(page, (params, route) => {
    if (params.get("room") !== soloRoom) return;
    connection = route;
    route.onClose(() => { closed = true; });
  });
  const warning = page.getByText("You're the only one here. Check the code is right.", { exact: true });
  await enterField(page, site, "Host", "Create field");
  await expect(warning).toBeHidden();
  await enterField(page, `${site}?room=test-room`, "Guest", "Join field");
  await expect(warning).toBeHidden();
  await enterField(page, site, "Guest", "Join field", "Highland", soloRoom);
  const self = { id: "self", name: "Guest^highland", hasVoted: false };
  const other = { id: "other", name: "Other", hasVoted: false };
  const update = (users) => connection.send(JSON.stringify({
    type: "state", hostId: "self", revealed: false, votes: null, users
  }));
  await expect(warning).toBeVisible();
  update([self, other]);
  await expect(warning).toBeHidden();
  update([self]);
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Back to start" }).click();
  await expect(page.getByRole("textbox", { name: "Join code" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Create field" })).toBeVisible();
  await expect(page).toHaveTitle("Udder Consensus | Planning poker");
  await expect.poll(() => closed).toBe(true);
});

for (const [path, reason] of [["/full", "the handshake is rejected with HTTP 403"], ["/unavailable", "the connection fails"]]) {
  test(`shows a retryable join message when ${reason}`, async ({ page }) => {
    await page.addInitScript((target) => {
      const BrowserWebSocket = window.WebSocket;
      window.WebSocket = class extends BrowserWebSocket {
        constructor() { super(target); }
      };
    }, new URL(path, site).href.replace(/^http:/, "ws:"));
    await page.goto(`${site}?room=test-room`);
    const name = page.getByRole("textbox", { name: "Your name" });
    const joinField = page.getByRole("button", { name: "Join field" });
    await name.fill("Guest");
    await selectBreed(page.locator("#entry-form"), "Highland");
    await joinField.click();
    await expect(page.getByText("Couldn't join. This field may be full or the connection is unavailable. Try again.")).toBeVisible();
    await expect(joinField).toBeEnabled();
    await expect(name).toHaveValue("Guest");
  });
}

test("rejoins after server shutdown as a new participant without a vote", async ({ page: host, browser }) => {
  test.setTimeout(90_000);
  const guestContext = await browser.newContext();
  try {
    await enterField(host, site, "Host", "Create field");
    const shareLink = await host.getByRole("textbox", { name: "Shareable field link" }).inputValue();
    const guest = await guestContext.newPage();
    const identities = [];
    let activeRoute;
    let upstream;

    await guest.routeWebSocket(backend, (route) => {
      activeRoute = route;
      upstream = route.connectToServer();
      upstream.onMessage((raw) => {
        const message = JSON.parse(raw.toString());
        if (message.type === "welcome") identities.push(message.userId);
        route.send(raw);
      });
    });
    await enterField(guest, shareLink, "Guest", "Join field");
    activeRoute.send(JSON.stringify({ type: "error", message: "Rate limit exceeded" }));
    await expect(guest.getByText("Rate limit exceeded")).toBeVisible();
    await card(guest, "3").click();
    await expect(statuses(host).last()).toHaveText("Voted");

    await activeRoute.close({ code: 1001, reason: "server_shutdown" });
    await upstream.close();
    await expect(guest.getByRole("heading", { name: "Connection lost" })).toBeVisible();
    await expect(roster(host)).toHaveCount(1, { timeout: departureTimeout });
    await guest.getByRole("button", { name: "Rejoin", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Estimation field" })).toBeVisible({ timeout: 15_000 });
    expect(identities).toHaveLength(2);
    expect(identities[1]).not.toBe(identities[0]);
    await expect(roster(host).last().locator(".cow-name")).toHaveText("Guest");
    await expect(statuses(host).last()).toHaveText("Waiting");
    await expect(card(guest, "3")).toHaveAttribute("aria-pressed", "false");
  } finally {
    await guestContext.close();
  }
});
