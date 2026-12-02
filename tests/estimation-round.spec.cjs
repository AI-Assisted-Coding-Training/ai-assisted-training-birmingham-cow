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

async function enterField(page, url, name, action) {
  await page.goto(url);
  await page.getByRole("textbox", { name: "Your name" }).fill(name);
  await page.getByRole("button", { name: action }).click();
  await expect(page.getByRole("heading", { name: "Estimation field" })).toBeVisible({ timeout: 15_000 });
}

test("plays a private Fibonacci round in three separate sessions", async ({ page: host, context, browser }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const voterContext = await browser.newContext();
  const observerContext = await browser.newContext();
  try {
    await enterField(host, site, "Host", "Create field");
    const shareLink = await host.getByRole("textbox", { name: "Shareable field link" }).inputValue();
    expect(new URL(shareLink).pathname).toBe(sitePath);
    expect(new URL(shareLink).searchParams.get("room")).toMatch(/^[a-f0-9]{32}$/);
    await host.getByRole("button", { name: "Copy link" }).click();
    await expect(host.getByText("Link copied.")).toBeVisible();
    expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(shareLink);

    const voter = await voterContext.newPage();
    const observer = await observerContext.newPage();
    await enterField(voter, shareLink, "Voter", "Join field");
    await enterField(observer, shareLink, "Observer", "Join field");
    const pages = [host, voter, observer];

    for (const [index, page] of pages.entries()) {
      const cows = roster(page);
      await expect(cows.locator(".cow-name")).toHaveText(["Host", "Voter", "Observer"]);
      await expect(cows.locator(".cow-art")).toHaveCount(3);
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
    }
    await expect(card(voter, "8")).toHaveAttribute("aria-pressed", "false");
    await expect(card(observer, "?")).toHaveAttribute("aria-pressed", "false");

    await host.getByRole("button", { name: "Reveal", exact: true }).click();
    for (const page of pages) {
      await expect(statuses(page)).toHaveText(["8", "?", "No vote"]);
      for (const value of deck) {
        await expect(card(page, value)).toBeDisabled();
      }
    }

    await host.getByRole("button", { name: "Reset", exact: true }).click();
    for (const page of pages) {
      await expect(statuses(page)).toHaveText(["Waiting", "Waiting", "Waiting"]);
      await expect(page.locator("#cards [aria-pressed=true]")).toHaveCount(0);
    }
    await card(observer, "13").click();
    await expect(statuses(host).last()).toHaveText("Voted");
    await observer.goto("about:blank");
    for (const page of [host, voter]) {
      await expect(roster(page)).toHaveCount(2, { timeout: departureTimeout });
      await expect(roster(page).filter({ hasText: "Observer" })).toHaveCount(0);
    }
  } finally {
    await Promise.all([voterContext.close(), observerContext.close()]);
  }
});

test("fits 50 cows at desktop and phone widths without moving survivors during room updates", async ({ page }) => {
  const users = Array.from({ length: 50 }, (_, index) => ({
    id: `cow-${index}`, name: index === 49 ? "W".repeat(32) : `Cow ${index}`, hasVoted: false
  }));
  let socket;
  const update = (roster) => socket.send(JSON.stringify({
    type: "state", hostId: users[0].id, revealed: false, votes: null, users: roster
  }));
  await page.routeWebSocket(backend, (route) => {
    socket = route;
    socket.send(JSON.stringify({ type: "welcome", userId: users[0].id }));
    update(users.slice(0, 1));
  });
  await enterField(page, site, users[0].name, "Create field");

  const cows = roster(page);
  const positions = () => cows.evaluateAll((tiles) => Object.fromEntries(tiles.map((tile) => {
    const { x, y, width, height } = tile.getBoundingClientRect();
    return [tile.querySelector(".cow-name").textContent, { x, y, width, height }];
  })));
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

  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await page.evaluate(() => window.scrollTo(0, 0));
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
    await cows.last().scrollIntoViewIfNeeded();
    await expect(cows.last()).toBeInViewport();
    const last = cows.last();
    const art = await last.locator(".cow-art").boundingBox();
    const name = await last.locator(".cow-name").boundingBox();
    const status = await last.locator(".cow-status").boundingBox();
    expect(art.y + art.height).toBeLessThan(name.y);
    expect(name.y + name.height).toBeLessThan(status.y);
  }

  const tail = cows.first().locator(".cow-tail");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(() => tail.evaluate((element) => element.getAnimations()[0]?.playState)).toBe("running");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => tail.evaluate((element) => element.getAnimations().length)).toBe(0);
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
    type: "state", hostId: breedUsers[0].id, revealed: votes !== null, votes, users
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

test("validates the trimmed name before opening a socket", async ({ page }) => {
  const connections = [];
  await page.routeWebSocket(backend, (route) => {
    const name = new URL(route.url()).searchParams.get("name");
    connections.push(name);
    route.send(JSON.stringify({ type: "welcome", userId: "self" }));
    route.send(JSON.stringify({
      type: "state", hostId: "self", revealed: false, votes: null,
      users: [{ id: "self", name, hasVoted: false }]
    }));
  });
  await page.goto(site);
  const nameInput = page.getByRole("textbox", { name: "Your name" });
  const create = page.getByRole("button", { name: "Create field" });
  for (const invalid of ["", "   ", "a".repeat(33)]) {
    await nameInput.fill(invalid);
    await create.click();
    await expect(page.getByText("Please enter a name between 1 and 32 characters.")).toBeVisible();
    await expect(nameInput).toHaveAttribute("aria-invalid", "true");
  }
  expect(connections).toEqual([]);
  await enterField(page, site, " A ", "Create field");
  await enterField(page, site, "a".repeat(32), "Create field");
  expect(connections).toEqual(["A", "a".repeat(32)]);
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
