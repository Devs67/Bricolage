/*
  Likes, comments, "nominate as best" and follows, inside each project's pop-up.
  Students sign in with their school Google account. Everything is saved by the
  Apps Script in apps-script/submit.gs, in the "Bricolage likes, comments & follows" sheet.
  Comments and follow requests only appear once you tick "Approved" in that sheet.

  Until GOOGLE_CLIENT_ID is filled in, none of this shows on the site.
*/

// Same Web app URL as in js/submit.js.
const SOCIAL_URL = "https://script.google.com/macros/s/AKfycbxXl2Wk31XvgT2H4AsqqtmYTbNVsz2iVX9F7Pt5xjaEbhGKn9CmbL6LHpPEP340_zGN/exec";
// Google sign-in: the OAuth client ID (ends in .apps.googleusercontent.com), and the school's
// email domain so the sign-in only offers school accounts. Both must match apps-script/submit.gs.
const GOOGLE_CLIENT_ID = "133690369218-jthoqki5lhiprkklo2mauedr2ik14gon.apps.googleusercontent.com";
const SCHOOL_DOMAIN = "sis.edu.in";

window.SOCIAL = (() => {
  if (!GOOGLE_CLIENT_ID) return null;

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const TOKEN = "bricolage-google-token";

  // Google's sign-in token lasts about an hour; after that the student signs in again. With "Keep me
  // signed in" ticked, the script swaps it for its own one (see stayToken in submit.gs) that lasts longer.
  const expired = (t) => {
    try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp * 1000 < Date.now() + 60e3; }
    catch { return true; }
  };
  let token = null;
  try { token = localStorage.getItem(TOKEN); } catch {}
  if (token && expired(token)) token = null;
  const keep = (t) => { token = t; try { t ? localStorage.setItem(TOKEN, t) : localStorage.removeItem(TOKEN); } catch {} };

  // The script takes a few seconds to answer, so taps show straight away and are saved in the background,
  // one after another. If saving fails, the tap is undone and a message says so.
  // The last answer is kept in the browser, so counts and comments show at once next time. What this
  // student has done only shows again for the same sign-in, so on a shared computer nobody sees someone else's.
  const CACHE = "bricolage-social";
  let saved = null;    // the latest answer from the script: counts, comments, and what this student has done
  let savedFor = null; // the sign-in that answer was for
  try { ({ out: saved, who: savedFor } = JSON.parse(localStorage.getItem(CACHE)) || {}); } catch {}
  let pending = [];    // taps not saved yet, shown on top of `saved`
  let data = null;     // what's on screen: `saved` with the pending taps added
  let queue = Promise.resolve();
  let current = null;  // { el, p } — the project pop-up that's open
  let note = "";       // a message under the buttons
  let busy = false;
  let stay = false;    // "Keep me signed in" is ticked
  let draft = "";      // a comment being written, kept while it's sent (and if sending fails)

  // A tap, added to a copy of the counts the way the script will save it
  function apply(d, op) {
    const m = d.mine;
    if (op.action === "like" || op.action === "nominate") {
      const key = op.action === "like" ? "likes" : "nominations";
      const had = m[key].includes(op.project);
      m[key] = had ? m[key].filter((id) => id !== op.project) : m[key].concat(op.project);
      d[key][op.project] = Math.max(0, (d[key][op.project] || 0) + (had ? -1 : 1));
    } else if (op.action === "follow") {
      const was = m.follows[op.student];
      if (was) delete m.follows[op.student]; else m.follows[op.student] = "requested";
      if (was === "following") d.followers[op.student] = Math.max(0, (d.followers[op.student] || 0) - 1);
    } else if (op.action === "comment") {
      (d.comments[op.project] = d.comments[op.project] || []).push({ name: d.user.name, text: op.text, time: op.time, pending: true });
    }
  }
  // Counts and approved comments only, without anything of this student's
  function everyone(d) {
    d.user = null;
    d.mine = null;
    for (const id in d.comments) d.comments[id] = d.comments[id].filter((c) => !c.pending);
    return d;
  }
  function remember() {
    try { localStorage.setItem(CACHE, JSON.stringify({ out: saved, who: savedFor })); } catch {}
  }
  function refresh() {
    if (!saved) { data = null; return; }
    data = JSON.parse(JSON.stringify(saved));
    if (!token || savedFor !== token) everyone(data);
    data.mine = data.mine || { likes: [], nominations: [], follows: {} };
    if (data.user) pending.forEach((op) => apply(data, op));
  }
  refresh();

  async function call(body) {
    const sentWith = token;
    const res = await fetch(SOCIAL_URL, { method: "POST", body: JSON.stringify({ ...body, token }) });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error || "Something went wrong — please try again.");
    if (token && !out.user) {
      keep(null);
      note = `Please sign in with your school account${SCHOOL_DOMAIN ? ` (…@${SCHOOL_DOMAIN})` : ""}.`;
    }
    // A load that finishes while taps are being saved would hide them, so the tap's own answer is used instead
    if (body.action !== "load" || !pending.length) {
      saved = out;
      savedFor = out.stay || sentWith;
      remember();
    }
    refresh();
    return out;
  }

  const ready = call({ action: "load" }).catch(() => { if (!data) note = "Likes and comments couldn't be loaded right now."; });

  // Google's sign-in script, loaded only when this is switched on.
  const google = new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => {
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        hd: SCHOOL_DOMAIN || undefined,
        callback: async (r) => {
          keep(r.credential);
          note = "";
          busy = true; render();
          try {
            const out = await call({ action: "load", stay });
            if (out.stay) { keep(out.stay); refresh(); }
          } catch (e) { note = e.message; }
          busy = false; render();
        },
      });
      resolve(window.google.accounts.id);
    };
    document.head.append(s);
  });

  const when = (t) => new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  function render() {
    if (!current) return;
    const { el, p } = current;
    const box = document.activeElement; // keep the cursor in the comment box when this redraws
    const typing = el.contains(box) && box.name === "text" ? [box.selectionStart, box.selectionEnd] : null;
    if (!data) {
      el.innerHTML = `<p class="social__who">${esc(note || "Loading likes and comments…")}</p>`;
      return;
    }
    const mine = data.mine || { likes: [], nominations: [], follows: {} };
    const liked = mine.likes.includes(p.id);
    const nominated = mine.nominations.includes(p.id);
    const follow = mine.follows[p.student] || "";
    const likes = data.likes[p.id] || 0;
    const noms = data.nominations[p.id] || 0;
    const followers = data.followers[p.student] || 0;
    const comments = (data.comments[p.id] || []).slice().sort((a, b) => a.time - b.time);
    const first = esc(String(p.student).split(" ")[0]);
    const followLabel = follow === "following" ? `Following ${first} ✓`
      : follow === "requested" ? "Follow requested — waiting for approval"
      : `Follow ${first}`;
    const dis = busy ? " disabled" : "";

    el.innerHTML = `
      <div class="social__bar">
        <button class="social__btn" data-do="like" aria-pressed="${liked}"${dis}>
          <span aria-hidden="true">${liked ? "♥" : "♡"}</span> ${liked ? "Liked" : "Like"} <b>${likes}</b></button>
        <button class="social__btn" data-do="nominate" aria-pressed="${nominated}"${dis}>
          <span aria-hidden="true">★</span> ${nominated ? "Nominated as best" : "Nominate as best"} <b>${noms}</b></button>
        ${p.student ? `<button class="social__btn" data-do="follow" data-follow="${follow || "none"}" aria-pressed="${follow === "following"}"${dis}>
          ${followLabel} <b>${plural(followers, "follower")}</b></button>` : ""}
      </div>
      <p class="social__note${note && !busy ? " social__note--error" : ""}" aria-live="polite">${busy ? "Saving…" : esc(note)}</p>
      ${data.user
        ? `<p class="social__who">Signed in as ${esc(data.user.name)} · <button type="button" data-do="signout">Sign out</button></p>`
        : `<div class="social__signin"><p>Sign in with your school Google account to like, nominate, follow or comment.</p><div class="social__gbtn"></div>
            <label class="social__stay"><input type="checkbox"${stay ? " checked" : ""}> Keep me signed in <small>not on a shared computer</small></label></div>`}

      <p class="sheet__best-label social__title">Comments${comments.length ? ` (${comments.length})` : ""}</p>
      ${comments.length
        ? `<ol class="social__comments">${comments.map((c) => `
            <li${c.pending ? ' class="is-pending"' : ""}>
              <span class="social__meta"><b>${esc(c.name)}</b> · ${when(c.time)}${c.pending ? " · waiting for approval, only you can see it" : ""}</span>
              <p>${esc(c.text)}</p>
            </li>`).join("")}</ol>`
        : `<p class="social__who">No comments yet.</p>`}
      ${data.user ? `<form class="social__form">
          <textarea name="text" maxlength="500" rows="3" required aria-label="Your comment" placeholder="Say something kind and useful about this project…">${esc(draft)}</textarea>
          <button class="btn" type="submit"${dis}>Post comment</button>
          <small>Comments appear once the design team approves them.</small>
        </form>` : ""}`;

    if (typing && el.querySelector(".social__form textarea")) {
      const box = el.querySelector(".social__form textarea");
      box.focus({ preventScroll: true });
      box.setSelectionRange(...typing);
    }
    const gbtn = el.querySelector(".social__gbtn");
    if (gbtn) google.then((id) => id.renderButton(gbtn, { theme: "outline", size: "large", text: "signin_with" }));
  }

  async function act(body) {
    if (data && data.user && (!token || expired(token))) {
      keep(null);
      refresh();
      note = "Your sign-in ran out — please sign in again.";
      render();
      return;
    }
    if (!data || !data.user) {
      note = "Sign in first — use the Google button below.";
      render();
      return;
    }
    const op = { ...body, time: Date.now() };
    pending.push(op);
    if (op.action === "comment") draft = "";
    note = "";
    refresh(); render();
    queue = queue.then(async () => {
      try {
        await call(op);
      } catch (e) {
        note = op.action === "comment" ? "Your comment wasn't sent — it's back in the box. Please try again."
          : op.action === "follow" ? "Your follow wasn't saved — please try again."
          : `Your ${op.action === "like" ? "like" : "nomination"} wasn't saved — please try again.`;
        if (op.action === "comment" && !draft) draft = op.text;
      }
      pending = pending.filter((x) => x !== op);
      refresh(); render();
    });
  }

  document.addEventListener("click", (e) => {
    const b = current && e.target.closest(".social [data-do]");
    if (!b || b.disabled) return;
    const { p } = current;
    const what = b.dataset.do;
    if (what === "signout") {
      keep(null);
      window.google?.accounts.id.disableAutoSelect();
      pending = [];
      if (saved) { saved = everyone(saved); savedFor = null; remember(); }
      note = "";
      refresh(); render();
      call({ action: "load" }).then(render, () => {});
    } else if (what === "follow") act({ action: "follow", student: p.student });
    else act({ action: what, project: p.id });
  });

  document.addEventListener("change", (e) => {
    if (e.target.closest(".social__stay")) stay = e.target.checked;
  });

  document.addEventListener("input", (e) => {
    if (e.target.closest(".social__form")) draft = e.target.value;
  });

  document.addEventListener("submit", (e) => {
    const form = current && e.target.closest(".social__form");
    if (!form) return;
    e.preventDefault();
    draft = form.text.value.trim();
    if (draft) act({ action: "comment", project: current.p.id, text: draft });
  });

  return {
    // main.js calls this when a project's pop-up opens
    show(el, p) {
      current = { el, p };
      note = "";
      draft = "";
      render();
      ready.then(() => { if (current && current.el === el) render(); });
    },
  };
})();
