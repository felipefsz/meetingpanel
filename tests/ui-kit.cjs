"use strict";

// UI kit primitives (popover and menu): behavior, ARIA, keyboard and motion.
// Needs the panel server running (PANEL_TEST_URL, default http://127.0.0.1:9387).
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const base = process.env.PANEL_TEST_URL || "http://127.0.0.1:9387";

(async () => {
  const browser = await chromium.launch({ executablePath: require("./browser-path.cjs").chromeExecutable(), args: ["--no-sandbox"] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${base}/panel.html`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.UIKit && document.querySelector("#connectionStatus")?.getAttribute("aria-haspopup"));

    // 1. Springs become compositor-friendly easings with a sane duration.
    const spring = await page.evaluate(() => window.UIKit.spring("menuOpen"));
    assert.match(spring.easing, /^(linear\(|cubic-bezier\()/);
    assert.ok(spring.duration >= 160 && spring.duration <= 900, `spring duration ${spring.duration}`);

    // 2. Popover: aria wiring, open, grow animation, Escape returns focus.
    const trigger = page.locator("#connectionStatus");
    const panel = page.locator(".connection-menu .sync-status");
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await panel.isHidden(), true);
    await trigger.click();
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    assert.equal(await panel.isVisible(), true);
    assert.equal(await page.locator(".connection-menu").getAttribute("open"), "");
    const growing = await panel.evaluate((element) => element.getAnimations().length);
    assert.ok(growing >= 1, "panel should grow with an animation");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector(".connection-menu .sync-status").hidden);
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "connectionStatus", "focus returns to the trigger");

    // 3. Only one popover is open at a time; outside press closes.
    await trigger.click();
    await page.locator(".notification-menu [data-ui-trigger]").click();
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator(".notification-menu [data-ui-trigger]").getAttribute("aria-expanded"), "true");
    await page.mouse.click(5, 450);
    await page.waitForFunction(() => document.querySelector(".notification-history").hidden);

    // 4. Menu primitive: roles, arrows, Home/End, typeahead, activation and Escape.
    await page.evaluate(() => {
      const root = document.createElement("div");
      root.id = "testMenu";
      root.dataset.uiMenu = "";
      root.style.cssText = "position:fixed;left:40px;top:300px";
      root.innerHTML = `<button type="button" data-ui-trigger id="testMenuTrigger">Menu</button>
        <div data-ui-panel hidden>
          <button type="button" role="menuitem" class="ui-menu-item"><span class="ui-menu-item-icon"></span><span>Alpha</span></button>
          <button type="button" role="menuitem" class="ui-menu-item"><span class="ui-menu-item-icon"></span><span>Bravo</span></button>
          <button type="button" role="menuitem" aria-disabled="true" class="ui-menu-item"><span class="ui-menu-item-icon"></span><span>Skipped</span></button>
          <button type="button" role="menuitemcheckbox" aria-checked="false" data-ui-keep-open class="ui-menu-item"><span class="ui-menu-item-icon"></span><span>Charlie</span></button>
        </div>`;
      document.body.append(root);
      window.UIKit.init(root.parentElement);
      window.__picked = [];
      root.querySelectorAll('[role^="menuitem"]').forEach((item) => item.addEventListener("click", () => window.__picked.push(item.textContent.trim())));
    });
    const menuTrigger = page.locator("#testMenuTrigger");
    await menuTrigger.focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Alpha");
    assert.equal(await page.locator("#testMenu [data-ui-panel]").getAttribute("role"), "menu");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Charlie", "disabled items are skipped");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Alpha", "focus wraps around");
    await page.keyboard.press("End");
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Charlie");
    await page.keyboard.press("Home");
    await page.keyboard.type("b");
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Bravo", "typeahead");
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => window.__picked), ["Bravo"]);
    await page.waitForFunction(() => document.querySelector("#testMenu [data-ui-panel]").hidden);
    assert.equal(await page.evaluate(() => document.activeElement.id), "testMenuTrigger", "activation closes and restores focus");
    await menuTrigger.click();
    await page.locator('[role="menuitemcheckbox"]').click();
    assert.equal(await page.locator('[role="menuitemcheckbox"]').getAttribute("aria-checked"), "true");
    assert.equal(await page.locator("#testMenu [data-ui-panel]").isVisible(), true, "data-ui-keep-open keeps the menu open");
    await page.keyboard.press("Escape");

    // 5. Reduced motion: the panel opens without any animation.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await trigger.click();
    assert.equal(await panel.evaluate((element) => element.getAnimations().length), 0, "no animation with reduced motion");
    await page.keyboard.press("Escape");

    // 6. Toast anatomy: icon, message, dismiss, status role; closes on demand.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => { document.querySelector("#toastRegion").replaceChildren(); notify("Mensagem de teste", "info"); notify("Falha de teste", "error"); });
    const toasts = page.locator("#toastRegion .toast");
    assert.equal(await toasts.count(), 2);
    assert.equal(await toasts.nth(0).getAttribute("role"), "status");
    assert.equal(await toasts.nth(1).getAttribute("role"), "alert", "errors are announced assertively");
    assert.equal((await toasts.nth(0).locator(".toast-message").textContent()).trim(), "Mensagem de teste");
    assert.ok(await toasts.nth(0).locator(".toast-icon svg").count(), "tone icon");
    await toasts.nth(0).locator(".toast-close").click();
    await page.waitForFunction(() => document.querySelectorAll("#toastRegion .toast").length === 1);

    // 7. Alert dialog: alertdialog role, Astryx alert spring, Escape closes.
    await page.evaluate(() => showDialog(elements.confirmDialog));
    assert.equal(await page.locator("#confirmDialog").getAttribute("role"), "alertdialog");
    const alertMotion = await page.evaluate(() => {
      const animations = document.querySelector("#confirmDialog > *").getAnimations();
      return {
        count: animations.length,
        duration: animations[0]?.effect.getTiming().duration,
        spring: window.UIKit.spring("alert").duration,
        frames: JSON.stringify(animations.flatMap((animation) => animation.effect.getKeyframes().map((frame) => frame.transform || "")))
      };
    });
    assert.ok(alertMotion.count >= 1, "alert dialog animates");
    assert.ok(Math.abs(alertMotion.duration - alertMotion.spring) <= 2, `alert uses the alert spring duration (${alertMotion.duration} vs ${alertMotion.spring})`);
    assert.match(alertMotion.frames, /scale\(1\.2\)/, "alert settles from 1.2x");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#confirmDialog").open);

    // 8. Press feedback composes with an element's own transform instead of replacing it.
    const pressed = await page.evaluate(async () => {
      const button = document.createElement("button");
      button.className = "button";
      button.textContent = "pressed";
      button.style.cssText = "position:fixed;left:200px;top:200px;transform:translateX(10px)";
      document.body.append(button);
      return button.id = "pressProbe";
    });
    const probe = page.locator("#pressProbe");
    const box = await probe.boundingBox();
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await page.waitForTimeout(250);
    const state = await probe.evaluate((element) => ({ scale: getComputedStyle(element).scale, transform: getComputedStyle(element).transform }));
    await page.mouse.up();
    assert.equal(state.scale, "0.975", "pressed button scales down");
    assert.notEqual(state.transform, "none", "existing transform is kept");

    // 9. true/false selects are shown as switches but stay the source of truth.
    const switchState = await page.evaluate(() => {
      const select = document.querySelector("#timelineAutoStartOnHide");
      const toggle = select.previousElementSibling;
      const seen = [];
      select.addEventListener("change", () => seen.push(select.value));
      const before = { role: toggle.getAttribute("role"), checked: toggle.getAttribute("aria-checked"), value: select.value, label: toggle.getAttribute("aria-labelledby") };
      toggle.click();
      const afterClick = { checked: toggle.getAttribute("aria-checked"), value: select.value };
      select.value = "true";
      const afterAssign = toggle.getAttribute("aria-checked");
      select.disabled = true;
      const disabled = toggle.disabled;
      select.disabled = false;
      return { before, afterClick, afterAssign, disabled, seen, hasLabel: Boolean(document.getElementById(before.label)) };
    });
    assert.equal(switchState.before.role, "switch");
    assert.equal(switchState.before.checked, String(switchState.before.value === "true"));
    assert.notEqual(switchState.afterClick.value, switchState.before.value, "click flips the select");
    assert.equal(switchState.afterClick.checked, String(switchState.afterClick.value === "true"));
    assert.equal(switchState.seen.length, 1, "a change event reaches existing handlers");
    assert.equal(switchState.afterAssign, "true", "programmatic value assignment updates the switch");
    assert.ok(switchState.hasLabel, "switch is named by its label");

    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    console.log("UI kit checks passed.");
  }
  finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exit(1); });
