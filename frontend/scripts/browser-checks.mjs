// Scripted browser checks: drives the built frontend in headless Chrome with a stand-in wallet
// that forwards to the node's unlocked test accounts (not MetaMask), then compares the page with contract reads.
// Needs a freshly deployed chain (see README). Optional argument: screenshot folder (default: a temp folder).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ethers } from "ethers";

const CONFIG_FILE = process.env.CONFIG_FILE ?? new URL("../src/contracts/TicketResale.json", import.meta.url).pathname;
const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
const RPC_URL = process.env.RPC_URL ?? cfg.rpcUrl;
const APP_URL = process.env.APP_URL ?? "http://localhost:4173/";
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), "ticketchain-shots-"));
fs.mkdirSync(OUT, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ticketchain-checks-"));
const ACC = {
  organizer: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  buyer: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  second: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  unregistered: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
  third: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
  fourth: "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
};
const ROLE_OF = { "Second buyer": "second", "Third buyer": "third", "Fourth buyer": "fourth" };

const chrome = spawn(CHROME, [
  "--headless=new", "--remote-debugging-port=9334", `--user-data-dir=${profile}`,
  "--no-first-run", "--hide-scrollbars", "--window-size=1600,900", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch("http://127.0.0.1:9334/json/list")).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nid = 1; const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const cdp = (method, params = {}) => new Promise((res, rej) => {
  const id = nid++; pending.set(id, (m) => (m.error ? rej(new Error(method + ": " + m.error.message)) : res(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const evalJs = async (expr) => {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("eval: " + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result.value;
};
const waitFor = async (expr, label, ms = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await evalJs(`!!(${expr})`)) return true; await sleep(250); }
  throw new Error("timeout waiting for " + label);
};
let pass = 0, fail = 0;
const check = async (label, expr, ms = 20000) => {
  try { await waitFor(expr, label, ms); pass++; console.log("PASS", label); }
  catch { fail++; console.log("FAIL", label); }
};
const shot = async (name) => {
  await sleep(600);
  const { data } = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, "base64"));
};
const scrollTo = (id, offset = 80) => evalJs(`(() => { const el = document.getElementById(${JSON.stringify(id)}); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - ${offset}); })()`);
const clickSel = (sel) => evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el || el.disabled) throw new Error("missing/disabled " + ${JSON.stringify(sel)}); el.click(); })()`);
const clickText = (text) => evalJs(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(text)} && !x.disabled); if (!b) throw new Error("no button " + ${JSON.stringify(text)}); b.click(); })()`);
const dismissAll = () => evalJs(`document.querySelectorAll('.tx-close').forEach((b) => b.click())`);
const toast = (text) => `[...document.querySelectorAll('.tx-panel .tx')].some((n) => n.textContent.includes(${JSON.stringify(text)}))`;
const sectionHas = (heading, text) => `(() => { const h = document.getElementById(${JSON.stringify(heading)}); return h && h.closest('section').textContent.includes(${JSON.stringify(text)}); })()`;
const switchTo = async (key, role) => {
  await dismissAll();
  await evalJs(`window.__switch(${JSON.stringify(ACC[key])})`);
  await waitFor(`document.querySelector('.account')?.textContent.includes(${JSON.stringify(role)})`, "switch " + key);
  await sleep(1200); // let the per-account reload land
};
const rpc = async (method, params = []) => {
  const r = await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return (await r.json()).result;
};
const enterButton = (n) => `[aria-label="Enter resale draw for ticket #${n} (deposit 0.1 ETH)"]`;

const stub = `(() => {
  const RPC = ${JSON.stringify(RPC_URL)};
  let account = ${JSON.stringify(ACC.buyer.toLowerCase())};
  const listeners = {}; let id = 1;
  async function rpc(method, params) {
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: id++, method, params: params || [] }) });
    const j = await r.json();
    if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
    return j.result;
  }
  window.ethereum = {
    isMetaMask: true,
    async request({ method, params }) {
      if (method === "eth_accounts" || method === "eth_requestAccounts") return [account];
      if (method === "eth_chainId") return "0x7a69";
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      return rpc(method, params);
    },
    on(ev, fn) { (listeners[ev] ||= []).push(fn); },
    removeListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); },
  };
  window.__switch = (a) => { account = a.toLowerCase(); (listeners.accountsChanged || []).forEach((f) => f([account])); };
})();`;

const tab = async (key) => { await clickSel(`#tab-${key}`); await sleep(400); };
const full = async (name, width, mobile) => {
  await cdp("Emulation.setDeviceMetricsOverride", { width, height: mobile ? 844 : 900, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await sleep(700);
  const h = await evalJs(`document.documentElement.scrollHeight`);
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: h, scale: 1 } });
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, "base64"));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 2, mobile: false });
  await sleep(400);
};
const both = async (name) => { await full(`${name}-desktop`, 1440, false); await full(`${name}-mobile`, 390, true); };
const card = `document.querySelector('.draw-card')`;

try {
  await cdp("Page.enable"); await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 2, mobile: false });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: stub });
  await cdp("Page.navigate", { url: APP_URL });
  await waitFor(`document.querySelector('[aria-label="Buy ticket #1 for 0.1 ETH"]') && !document.querySelector('[aria-label="Buy ticket #1 for 0.1 ETH"]').disabled`, "page ready");
  await evalJs(`document.fonts.ready.then(() => true)`);

  // 1. Initial marketplace
  await check("hero: 'Face value only' policy", `document.querySelector('.facts-bar').textContent.includes('Face value only')`);
  await check("hero: max price + random draw", `document.querySelector('.facts-bar').textContent.includes('Max 0.1 ETH · random draw')`);
  await check("hero: no block number", `!document.querySelector('.facts-bar').textContent.includes('block')`);
  await check("one consolidated sale card with 5 remaining", `document.querySelectorAll('.sale-card').length === 1 && document.querySelector('.sale-card').textContent.includes('5 remaining')`);
  await check("eligibility: P-001, 0 / 1 used, Eligible", sectionHas("participation-heading", "P-001") + " && " + sectionHas("participation-heading", "0 / 1 used") + " && " + sectionHas("participation-heading", "Eligible"));
  await check("withdraw disabled with zero proceeds", `[...document.querySelectorAll('button')].find((b) => b.textContent === 'Withdraw proceeds').disabled`);
  await check("verification collapsed by default", `!document.querySelector('details.verification').open`);
  await both("01-initial-marketplace");

  // 2. Unregistered wallet cannot buy
  await switchTo("unregistered", "Unregistered user");
  await check("unregistered: chip 'Not registered'", sectionHas("participation-heading", "Not registered"));
  await clickSel('[aria-label="Buy ticket #1 for 0.1 ETH"]');
  await check("unregistered purchase rejected by contract", toast("Not a registered participant"));
  await dismissAll();

  // 3. Buyer buys (lowest ID = #1)
  await switchTo("buyer", "Buyer");
  await clickSel('[aria-label="Buy ticket #1 for 0.1 ETH"]');
  await check("buyer purchase confirmed", toast("Confirmed"));
  await check("sale card now 4 remaining, buys #2 next", `document.querySelector('.sale-card').textContent.includes('4 remaining') && document.querySelector('[aria-label="Buy ticket #2 for 0.1 ETH"]')`);
  await check("buyer at participant limit", sectionHas("participation-heading", "Limit reached") + " && " + sectionHas("participation-heading", "1 / 1 used"));
  await check("My tickets tab shows count 1", `document.querySelector('#tab-tickets').textContent === 'My tickets1'`);
  await dismissAll();
  await tab("tickets");
  await check("buyer owns ticket #1", `document.querySelector('[aria-label="Resale price for ticket 1"]')`);
  await both("02-purchased-ticket");

  // 4. Cap rejection, then valid listing
  await evalJs(`(() => { const i = document.querySelector('[aria-label="Resale price for ticket 1"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "0.30"); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(300);
  await clickText("List for resale");
  await check("0.30 ETH listing rejected (above event cap)", toast("Resale price above this event's cap"));
  await dismissAll();
  await clickText("Face value"); await sleep(300);
  await both("03-listing-form");
  await clickText("List for resale");
  await check("face-value listing confirmed", toast("Confirmed"));
  await check("my ticket shows open draw", sectionHas("my-tickets-heading", "Resale draw open at 0.1 ETH · 0 entries"));
  await dismissAll();
  await tab("market");
  await check("seller sees 'Your listing' chip, no entry button", sectionHas("resale-heading", "Your listing") + ` && !document.querySelector('${enterButton(1)}')`);
  await check("countdown progress bar present", `${card}.querySelector('[role=progressbar]')`);

  // 5. Three eligible buyers enter
  for (const [key, role] of [["second", "Second buyer"], ["third", "Third buyer"], ["fourth", "Fourth buyer"]]) {
    await switchTo(key, role);
    await waitFor(`document.querySelector('${enterButton(1)}') && !document.querySelector('${enterButton(1)}').disabled`, "enter button " + key);
    await clickSel(enterButton(1));
    await check(`${role} entry confirmed`, toast("Confirmed"));
    await check(`${role} sees Entered chip + escrow, pending entry 1`, sectionHas("resale-heading", "Entered") + " && " + sectionHas("resale-heading", "0.1 ETH in escrow") + " && " + `document.querySelector('#participation-heading').closest('section').textContent.includes('Pending entries1')`);
    await check(`${role} balance shows escrow`, sectionHas("credits-heading", "In escrow (pending draws)0.1 ETH"));
    await dismissAll();
  }
  await check("draw shows 3 entrants and 0.3 ETH held", sectionHas("resale-heading", "3 · 0.3 ETH held"));
  await both("04-active-draw-entered");

  // 6. Entrant cannot buy a primary ticket; unregistered cannot enter
  await clickSel('[aria-label="Buy ticket #2 for 0.1 ETH"]');
  await check("entrant buying a 2nd ticket rejected (participant limit)", toast("Participant limit reached"));
  await dismissAll();
  await switchTo("unregistered", "Unregistered user");
  await clickSel(enterButton(1));
  await check("unregistered entry rejected by contract", toast("Not a registered participant"));
  await dismissAll();

  // 7. Close after the window, pending allocation, then draw
  await rpc("evm_increaseTime", [61]); await rpc("evm_mine");
  await check("entries-closed chip after deadline", sectionHas("resale-heading", "Entries closed"));
  await clickText("Close entries & request randomness");
  await check("close + randomness request confirmed", toast("Confirmed"));
  await check("awaiting randomness chip + entries frozen", sectionHas("resale-heading", "Awaiting randomness") + " && " + sectionHas("resale-heading", "Entries frozen"));
  await dismissAll();
  await both("05-pending-allocation");
  await clickText("Draw winner (mock randomness)");
  await check("mock randomness fulfilment confirmed", toast("Confirmed"));
  await check("result shows winner out of 3 entrants", sectionHas("resale-heading", "out of 3 entrants"));
  await dismissAll();
  const winnerRole = await evalJs(`(() => { const t = document.querySelector('.draw-results').textContent; return ["Second buyer","Third buyer","Fourth buyer"].find((r) => t.includes(r)); })()`);
  const winner = ROLE_OF[winnerRole];
  console.log("winner:", winnerRole);

  // 8. Winner: allocated to you; owns the ticket
  await switchTo(winner, winnerRole);
  await tab("draws");
  await check("winner sees 'Allocated to you' and no refund", sectionHas("my-draws-heading", "Allocated to you") + ` && ![...document.querySelectorAll('button')].some((b) => b.textContent === 'Claim refund')`);
  await evalJs(`document.querySelector('details.results') && (document.querySelector('details.results').open = true)`);
  await both("06-successful-allocation");
  await tab("tickets");
  await check("winner owns ticket #1", `document.querySelector('[aria-label="Resale price for ticket 1"]')`);

  // 9. Losers: refund available, claim
  let shotTaken = false;
  for (const [key, role] of [["second", "Second buyer"], ["third", "Third buyer"], ["fourth", "Fourth buyer"]]) {
    if (key === winner) continue;
    await switchTo(key, role);
    await check(`${role} balance shows refundable 0.1 ETH`, sectionHas("credits-heading", "Refundable deposits0.1 ETH"));
    await check(`${role} My draws tab count shows 1`, `document.querySelector('#tab-draws').textContent === 'My draws1'`);
    if (!shotTaken) await full("07a-refund-balance-desktop", 1440, false);
    await clickText("Claim refunds in My draws"); await sleep(400);
    await check(`${role} sees 'Not selected · refund available'`, sectionHas("my-draws-heading", "Not selected · refund available"));
    if (!shotTaken) { await both("07-unsuccessful-refund"); shotTaken = true; }
    await clickText("Claim refund");
    await check(`${role} refund confirmed`, toast("Confirmed"));
    await check(`${role} refunded; eligible again`, sectionHas("my-draws-heading", "Not selected · refunded") + " && " + sectionHas("participation-heading", "0 / 1 used"));
    await dismissAll();
  }

  // 10. Seller credited and withdraws
  await switchTo("buyer", "Buyer");
  await tab("draws");
  await check("seller sees 'Settled · sold'", sectionHas("my-draws-heading", "Settled · sold"));
  await check("seller proceeds 0.1 ETH", sectionHas("credits-heading", "Sale proceeds0.1 ETH"));
  await clickText("Withdraw proceeds");
  await check("seller withdrawal confirmed", toast("Confirmed"));
  await check("seller proceeds 0, withdraw disabled", sectionHas("credits-heading", "Sale proceeds0.0 ETH") + ` && [...document.querySelectorAll('button')].find((b) => b.textContent === 'Withdraw proceeds').disabled`);
  await dismissAll();

  // 11. Expired randomness -> failed draw -> refund (seller buys #2, lists; a fan enters)
  await tab("market");
  await clickSel('[aria-label="Buy ticket #2 for 0.1 ETH"]');
  await check("seller buys ticket #2", toast("Confirmed")); await dismissAll();
  await tab("tickets");
  await evalJs(`(() => { const i = document.querySelector('[aria-label="Resale price for ticket 2"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "0.1"); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(300); await clickText("List for resale");
  await check("ticket #2 listed", toast("Confirmed")); await dismissAll();
  const loser = ["second", "third", "fourth"].find((k) => k !== winner);
  const loserRole = { second: "Second buyer", third: "Third buyer", fourth: "Fourth buyer" }[loser];
  await switchTo(loser, loserRole);
  await tab("market");
  await clickSel(enterButton(2));
  await check("entry into draw #2 confirmed", toast("Confirmed")); await dismissAll();
  await rpc("evm_increaseTime", [61]); await rpc("evm_mine");
  await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Close entries'))`, "close button 2");
  await clickText("Close entries & request randomness");
  await check("draw #2 closed", toast("Confirmed")); await dismissAll();
  await rpc("evm_increaseTime", [3601]); await rpc("evm_mine");
  await check("expired chip after randomness timeout", sectionHas("resale-heading", "Expired · randomness timed out"));
  await both("08-expired-draw");
  await clickText("Cancel draw (randomness timed out)");
  await check("expire confirmed", toast("Confirmed")); await dismissAll();
  await tab("draws");
  await check("entrant sees 'Failed · refund available'", sectionHas("my-draws-heading", "Failed · refund available"));
  await both("09-failed-refund");
  await clickText("Claim refund");
  await check("failed-draw refund confirmed", toast("Confirmed"));
  await check("shows 'Failed · refunded'", sectionHas("my-draws-heading", "Failed · refunded"));
  await dismissAll();

  // 12. Admission (organizer, My tickets tab)
  await switchTo("organizer", "Organizer");
  await check("organizer eligibility card", sectionHas("participation-heading", "Organizer"));
  await tab("tickets");
  await check("organizer sees admission check", `document.getElementById('admission-heading')`);
  const pidLabel = { second: "P-002", third: "P-003", fourth: "P-004" }[winner];
  const wrongLabel = winner === "second" ? "P-003" : "P-002";
  const setSel = (label) => evalJs(`(() => { const s = document.querySelector('[aria-label="Participant ID presented for ticket 1"]'); const o = [...s.options].find((x) => x.textContent.startsWith(${JSON.stringify(label)})); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set; set.call(s, o.value); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await setSel(wrongLabel); await sleep(300);
  await evalJs(`document.querySelector('[aria-label="Participant ID presented for ticket 1"]').closest('li').querySelector('button').click()`);
  await check("wrong participant ID rejected at admission", toast("Participant does not hold this ticket"));
  await dismissAll();
  await setSel(pidLabel); await sleep(300);
  await evalJs(`document.querySelector('[aria-label="Participant ID presented for ticket 1"]').closest('li').querySelector('button').click()`);
  await check("holder admitted (redeemed)", toast("Confirmed"));
  await check("admission shows redeemed", sectionHas("admission-heading", "Redeemed · admitted"));
  await dismissAll();
  await both("10-admission");

  // 13. Winner sees redeemed ticket
  await switchTo(winner, winnerRole);
  await tab("tickets");
  await check("redeemed ticket shows status and no resale form", sectionHas("my-tickets-heading", "Redeemed at venue") + ` && !document.querySelector('[aria-label="Resale price for ticket 1"]')`);
  await both("11-redeemed");

  // 14. Verification: compare what the page shows with direct contract reads
  const c = new ethers.Contract(cfg.address, cfg.abi, new ethers.JsonRpcProvider(RPC_URL));
  const [bps, win, lim, tmo, maxT, org, all] = await Promise.all([c.maxMarkupBps(), c.entryWindow(), c.MAX_PER_PARTICIPANT(), c.RANDOMNESS_TIMEOUT(), c.maxTickets(), c.organizer(), c.getAllTickets()]);
  const chainStatus = (t) => (!t.isSold ? "Available" : t.redeemed ? "Redeemed" : t.isListed ? "In resale draw · " + ethers.formatEther(t.resalePrice) + " ETH" : "Owned");
  const expected = all.map((t) => ({ id: "#" + t.id, owner: t.owner, status: chainStatus(t) }));
  await evalJs(`document.querySelector('details.verification').open = true`);
  await check("main verification section opens", `document.querySelector('details.verification').open`);
  const ui = await evalJs(`[...document.querySelectorAll('details.verification tbody tr')].map((r) => ({ id: r.cells[0].textContent, owner: r.cells[2].querySelector('code').title, status: r.cells[3].textContent }))`);
  console.log("ledger (chain):", JSON.stringify(expected));
  console.log("ledger (page): ", JSON.stringify(ui));
  await check("ledger rows match getAllTickets() (id, full owner, status)", `${JSON.stringify(JSON.stringify(ui))} === ${JSON.stringify(JSON.stringify(expected))}`);
  const dd = (label) => `[...document.querySelectorAll('details.verification dt')].find((d) => d.textContent === ${JSON.stringify(label)})?.nextElementSibling.textContent`;
  const pctText = Number(bps) === 0 ? "0% (face value only)" : Number(bps) / 100 + "%";
  await check("Maximum markup matches maxMarkupBps", `${dd("Maximum markup")} === ${JSON.stringify(pctText)}`);
  await check("Entry window matches entryWindow", `${dd("Entry window")} === ${JSON.stringify(win + " s")}`);
  await check("Participant limit matches MAX_PER_PARTICIPANT", `${dd("Participant limit")} === ${JSON.stringify(lim + " ticket or pending entry")}`);
  await check("raw values match contract", `${dd("maxMarkupBps")} === "${bps}" && ${dd("entryWindow")} === "${win} seconds" && ${dd("MAX_PER_PARTICIPANT")} === "${lim}" && ${dd("RANDOMNESS_TIMEOUT")} === "${tmo} seconds" && ${dd("maxTickets")} === "${maxT}"`);
  await check("ledger count matches", `document.querySelector('.verif-count').textContent === "· ${all.length} issued"`);
  await check("organizer short address has full address in title", `document.querySelector('details.verification [title="${org}"]')`);
  await check("advanced details and assumptions collapsed by default", `[...document.querySelectorAll('details.subdetails')].every((d) => !d.open)`);
  await both("12-verification-open");
  await evalJs(`document.querySelectorAll('details.subdetails').forEach((d) => (d.open = true))`);
  await check("disclosures present", `(() => { const t = document.querySelector('details.verification').textContent; return t.includes('Not proof of unique people') && t.includes('Not secure') && t.includes('cannot be observed or prevented') && t.includes('Controls the registry and admission') && t.includes(${JSON.stringify(RPC_URL)}); })()`);
  await both("13-verification-all-open");
} catch (e) {
  fail++;
  console.error("ERROR", e.message);
  const { data } = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`${OUT}/error.png`, Buffer.from(data, "base64"));
} finally {
  console.log(`\nRESULT: ${pass} passed, ${fail} failed (screenshots in ${OUT})`);
  ws.close(); chrome.kill();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold files */ }
  process.exitCode = fail ? 1 : 0;
}
