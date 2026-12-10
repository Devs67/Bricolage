/*
  The goodbye popup: asks visitors for their name, whether they liked the site, and any feedback.
  It opens when the visitor presses back (phone or computer), on a computer when the mouse leaves
  through the top of the page (towards the tabs and the close button), and on a phone at the end of
  the page. Browsers don't let a site show its own popup once a tab is being closed.
  At most once every 30 days per browser; after it, back works as normal.
  Answers are saved by apps-script/submit.gs, in the "Feedback" tab of the likes & comments sheet.
*/
(() => {
  // Same Web app URL as in js/submit.js.
  const FEEDBACK_URL = "https://script.google.com/macros/s/AKfycbxXl2Wk31XvgT2H4AsqqtmYTbNVsz2iVX9F7Pt5xjaEbhGKn9CmbL6LHpPEP340_zGN/exec";
  const STORE = "bricolage-goodbye";
  const DAYS = 30;
  const MIN_SECONDS = 10; // on the page before it may open

  try { if (Date.now() - Number(localStorage.getItem(STORE)) < DAYS * 864e5) return; } catch {}

  const start = Date.now();
  let shown = false;

  // Returns true if it opened. fromBack: the visitor pressed back, which counts as being on the page long enough.
  function open(fromBack) {
    if (shown || (!fromBack && Date.now() - start < MIN_SECONDS * 1000)) return false;
    // Never over an open project (someone may be signing in or commenting) or while typing.
    if (document.querySelector("dialog[open]") || document.activeElement?.matches("input, textarea, select")) return false;
    shown = true;
    try { localStorage.setItem(STORE, Date.now()); } catch {}

    const box = document.createElement("dialog");
    box.className = "bye";
    box.setAttribute("aria-labelledby", "bye-title");
    box.innerHTML = `
      <div class="bye__inner" data-lenis-prevent>
        <button class="sheet__close" type="button" data-bye="close" aria-label="Close">Close ✕</button>
        <p class="bye__hand">off already?</p>
        <h2 class="bye__title" id="bye-title">Hey, thank you for visiting!</h2>
        <p class="bye__lead">Every good design starts with feedback. Before you go, help us make this one better.</p>
        <form class="bye__form">
          <label class="field">
            <span>May we know your name? <small>optional · first name is enough</small></span>
            <input name="name" maxlength="60" autocomplete="given-name" placeholder="e.g. Aanya">
          </label>
          <fieldset class="field">
            <legend>Did you like the site? *</legend>
            <div class="choices">
              <label class="choice"><input type="radio" name="liked" value="Loved it" required> ♥ Loved it</label>
              <label class="choice"><input type="radio" name="liked" value="It's good"> It's good</label>
              <label class="choice"><input type="radio" name="liked" value="Needs another prototype"> Needs another prototype</label>
            </div>
          </fieldset>
          <label class="field">
            <span>Any feedback? <small>optional</small></span>
            <textarea name="text" maxlength="600" rows="3" placeholder="What would you keep, fix or add?"></textarea>
          </label>
          <label class="hp" aria-hidden="true">Website <input name="website" tabindex="-1" autocomplete="off"></label>
          <div class="form__send">
            <button class="btn-more" type="submit">Send it <span aria-hidden="true">→</span></button>
            <button class="bye__later" type="button" data-bye="close">Maybe later</button>
            <p class="form__status form__status--error" role="status" aria-live="polite"></p>
          </div>
          <p class="bye__small">Only the design team sees this.</p>
        </form>
      </div>`;
    document.body.append(box);
    box.showModal();

    box.addEventListener("close", () => {
      box.remove();
      if (fromBack) history.back(); // carry on where they were going
    });
    box.addEventListener("click", (e) => {
      if (e.target === box || e.target.closest("[data-bye]")) box.close();
    });

    const form = box.querySelector("form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const send = form.querySelector(".btn-more");
      const status = form.querySelector(".form__status");
      const answer = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));
      send.disabled = true;
      status.textContent = "";
      try {
        const res = await fetch(FEEDBACK_URL, {
          method: "POST",
          body: JSON.stringify({ feedback: answer, website: answer.website }),
        });
        if (!(await res.json()).ok) throw new Error();
      } catch {
        send.disabled = false;
        status.textContent = "That didn't go through — try again in a moment.";
        return;
      }
      box.querySelector(".bye__hand").textContent = "noted!";
      box.querySelector(".bye__title").textContent = answer.name ? `Thank you, ${answer.name}!` : "Thank you!";
      box.querySelector(".bye__lead").textContent = "Back to the drawing board we go. Come by again soon, there's always something new on the wall.";
      form.remove();
      setTimeout(() => box.close(), 6000);
    });
    return true;
  }

  // Back button: once the visitor has tapped or clicked something (browsers ignore this step
  // otherwise), one extra step goes into the history, so the first back press lands here instead of leaving.
  const arm = () => {
    removeEventListener("click", arm, true);
    removeEventListener("keydown", arm, true);
    if (shown) return;
    history.replaceState({ ...history.state, byeBase: true }, "");
    history.pushState({ bye: true }, "");
  };
  addEventListener("click", arm, true);
  addEventListener("keydown", arm, true);
  addEventListener("popstate", () => {
    if (history.state?.byeBase && !open(true)) history.back(); // already asked, or busy: just go back
  });

  if (matchMedia("(hover: hover)").matches) {
    document.documentElement.addEventListener("mouseleave", (e) => { if (e.clientY <= 0) open(); });
  } else {
    const footer = document.querySelector(".site-footer");
    if (footer) new IntersectionObserver((seen) => { if (seen[0].isIntersecting) open(); }, { threshold: 0.6 }).observe(footer);
  }
})();
