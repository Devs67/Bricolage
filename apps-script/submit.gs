/*
  Bricolage — submission form mailer (Google Apps Script).
  The form on submit.html sends each submission here; this emails it to you
  with the photos (and video) attached. Submissions aren't saved to Google Drive.
  It also counts QR code scans (see logScan below) in a "Bricolage QR scans" sheet,
  and saves likes, comments, nominations and follows (see "Likes, comments…" below).

  Set up once:
    1. Go to https://script.google.com and click "New project".
    2. Delete what's there, paste this whole file, and click Save.
    3. Click Deploy → New deployment → the gear icon → "Web app".
         Execute as:     Me
         Who has access: Anyone
       Click Deploy, allow the permissions Google asks for, and copy the Web app URL.
    4. Paste that URL into SUBMIT_URL at the top of js/submit.js.

  If you change this file later: Deploy → Manage deployments → edit (pencil) →
  Version: "New version" → Deploy. The URL stays the same.

  Once, for the daily Claude review: pick "setup" in the function menu at the top
  and click Run. It prints a photo key in the log — give that key to Claude.
*/

const SUBJECT = "Bricolage submission";
const NEW_LABEL = "Bricolage/To review";

// Form field → label in the email. Labels match the column names in the sheet,
// except the school email: it's only for telling the student their project is live,
// and never goes in the sheet or on the site. Keep it first. The subject has no column either.
const FIELDS = [
  ["email", "School email"],
  ["project", "Project name"],
  ["student", "Student name"],
  ["grade", "Grade"],
  ["section", "Section"],
  ["type", "Type"],
  ["category", "Category"],
  ["teacher", "Teacher"],
  ["description", "Description (problem it solves)"],
  ["designedFor", "Designed for"],
  ["madeWith", "Made with"],
  ["link", "App / website / video link"],
  ["studentLed", "Student-led"],
  ["subject", "Subject (if made for an SA)"],
  ["steps", "How it works (one step per line)"],
  ["unit", "Unit (optional)"],
];
const REQUIRED = ["project", "student", "grade", "type", "category", "description"];

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.scan) return reply(logScan(d.scan));
    if (d.action) return reply(social(d));
    if (d.liveEmail) return reply(sendLive(d));
    if (d.website) return reply({ ok: true }); // hidden field only bots fill in
    if (d.feedback) return reply(saveFeedback(d.feedback));

    if (d.video && !["mp4", "webm"].includes(d.video.ext)) return reply({ ok: false, error: "Not a video" });
    const get = (k, max = 1500) => String(d[k] || "").trim().slice(0, max);
    const missing = REQUIRED.filter((k) => !get(k));
    if (missing.length) return reply({ ok: false, error: "Missing: " + missing.join(", ") });
    const email = get("email");
    if (email && !(/^[^\s@]+@[^\s@]+$/.test(email) && email.toLowerCase().endsWith("@" + SCHOOL_DOMAIN)))
      return reply({ ok: false, error: "Not a school email" });

    const photos = (d.photos || []).slice(0, 6).map((b64, i) =>
      Utilities.newBlob(Utilities.base64Decode(b64), "image/jpeg", `photo-${i + 1}.jpg`));
    if (!photos.length) return reply({ ok: false, error: "No photos" });
    const videos = d.video ? [Utilities.newBlob(Utilities.base64Decode(d.video.data), "video/" + d.video.ext, "video-1." + d.video.ext)] : [];

    const subject = `${SUBJECT}: ${get("project", 120)} — ${get("student", 80)}, ${get("grade", 10)}${get("section", 2)}`;
    const body = FIELDS.map(([k, label]) => `${label}:\n${get(k) || "—"}`).join("\n\n") +
      `\n\nPhotos: ${photos.length} attached` + (videos.length ? "\nVideo: 1 attached" : "");

    MailApp.sendEmail({
      to: Session.getEffectiveUser().getEmail(),
      subject,
      body,
      attachments: photos.concat(videos),
      name: "Bricolage website",
    });
    fileSubmissions();
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

// QR code scans: qr.html on the site sends one of these per scan. Each scan adds a row
// to the "Bricolage QR scans" sheet in your Drive, which is made the first time.
// Run this once by hand after pasting the new code: it asks for the Sheets permission,
// makes the sheet, and adds a "test" row you can delete.
function logScan(source = "test") {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty("SCAN_SHEET_ID");
  if (!id) {
    const ss = SpreadsheetApp.create("Bricolage QR scans");
    ss.getSheets()[0].getRange("A1:D1").setValues([["Time", "Source", "Total scans", "=COUNTA(A2:A)"]]);
    id = ss.getId();
    props.setProperty("SCAN_SHEET_ID", id);
  }
  SpreadsheetApp.openById(id).getSheets()[0].appendRow([new Date(), String(source).slice(0, 40)]);
  return { ok: true };
}

// Moves submission emails out of the inbox and under the "Bricolage/To review" label.
// Gmail can take a moment to find a new email, so anything missed is caught next time
// (and by the daily Claude review).
function fileSubmissions() {
  try {
    Utilities.sleep(2000);
    const label = GmailApp.getUserLabelByName(NEW_LABEL) || GmailApp.createLabel(NEW_LABEL);
    GmailApp.search(`subject:"${SUBJECT}" in:inbox`, 0, 50).forEach((t) => {
      t.addLabel(label);
      t.moveToArchive();
    });
  } catch (err) {
    console.warn(err); // never block a submission over this
  }
}

// The daily Claude review fetches a submission's photos and video here, using the key from setup().
// It only ever returns attachments from "Bricolage submission" emails, or from emails
// you have labelled "Bricolage/Approved" yourself (e.g. a student who emailed you directly).
const APPROVED_LABEL = "Bricolage/Approved";

function doGet(e) {
  const p = e.parameter;
  const key = PropertiesService.getScriptProperties().getProperty("PHOTO_KEY");
  if (!key || p.key !== key) return reply({ ok: false, error: "Not allowed" });
  const msg = GmailApp.getMessageById(p.id);
  const approved = msg && msg.getThread().getLabels().some((l) => l.getName() === APPROVED_LABEL);
  if (!msg || (msg.getSubject().indexOf(SUBJECT) !== 0 && !approved)) return reply({ ok: false, error: "Not a submission" });
  const isVideo = (a) => /\.(mp4|m4v|mov|webm)$/i.test(a.getName());
  const get = (files) => files.map((a) => Utilities.base64Encode(a.getBytes()));
  const files = msg.getAttachments();
  return reply({ ok: true, photos: get(files.filter((a) => !isVideo(a))), videos: get(files.filter(isVideo)),
    videoNames: files.filter(isVideo).map((a) => a.getName()) });
}

// Run once by hand: makes the photo key and prints it in the log.
function setup() {
  const key = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty("PHOTO_KEY", key);
  console.log("Photo key for Claude: " + key);
}

/* ===== "Your project is live" email =====
  Goes to the student by itself once a project you approved is on the site (see emailLive below).
  The email is email/live.html from the site, filled in from the project's row in the sheet.

  Set up once: pick "startLiveEmails" in the function menu at the top, click Run and allow the
  permissions Google asks for. From then on it checks every 10 minutes. The same check moves
  submission, comment and follow emails out of your inbox and under the Bricolage labels.
  To see the email yourself first: pick "testLive" and click Run.

  The daily Claude review can also send it, with { liveEmail: student's address, project: id, key },
  for projects that didn't come through the form. Only to school addresses.
*/
const SITE = "https://bricolagebysis.com/";
const PROJECTS_CSV = "https://docs.google.com/spreadsheets/d/1nfndCiDsoo7IYA96H_1E5rf7iFPwzxvn5BN9xu2u8PI/gviz/tq?tqx=out:csv&sheet=Projects";

const EMAILED_LABEL = "Bricolage/Student emailed";

// Comment and follow emails (see notify below) go under this label, out of the inbox.
const SOCIAL_LABEL = "Bricolage/Comments & follows";

function fileSocial() {
  try {
    const label = GmailApp.getUserLabelByName(SOCIAL_LABEL) || GmailApp.createLabel(SOCIAL_LABEL);
    GmailApp.search('from:me in:inbox {subject:"Bricolage: new comment to approve" subject:"Bricolage: follow request to approve"}', 0, 50)
      .forEach((t) => {
        t.addLabel(label);
        t.moveToArchive();
      });
  } catch (err) {
    console.warn(err); // never block the student emails over this
  }
}

function startLiveEmails() {
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === "emailLive")
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("emailLive").timeBased().everyMinutes(10).create();
  emailLive();
  console.log("On: students are emailed when their project goes live.");
}

// Emails the student of every approved or published submission that is now on the site, once.
// The address is the "School email" on the form, so submissions without one are left alone.
function emailLive() {
  fileSubmissions();
  fileSocial();
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return;
  try {
    const emailed = GmailApp.getUserLabelByName(EMAILED_LABEL) || GmailApp.createLabel(EMAILED_LABEL);
    const threads = GmailApp.search(
      "{label:bricolage-approved label:bricolage-published} -label:bricolage-student-emailed newer_than:60d", 0, 100);
    const found = threads.map((thread) => Object.assign({ thread }, submission(thread))).filter((x) => x.to);
    if (!found.length) return;

    const projects = liveProjects(fetchText(PROJECTS_CSV));
    found.forEach(({ thread, to, title, first }) => {
      const p = projects.find((x) => same(x.title, title) && letters(x.student).startsWith(letters(first)));
      if (!p || UrlFetchApp.fetch(p.photo, { muteHttpExceptions: true }).getResponseCode() !== 200) return;
      thread.addLabel(emailed); // first, so a problem here can never email a student twice
      try {
        if (!GmailApp.search(`in:sent to:${to} subject:"${p.title} is live on Bricolage"`, 0, 1).length)
          mailLive(to, p, projects);
      } catch (err) {
        thread.removeLabel(emailed); // tried again next time
        console.warn(err);
      }
    });
  } finally {
    lock.releaseLock();
  }
}

// Capitals, spaces and punctuation don't matter.
function same(a, b) {
  return letters(a) === letters(b);
}

function letters(s) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// The teacher named in the project's Teacher column, looked up in the "Teachers" tab of the
// likes & comments sheet (column A: the names students write, comma-separated; column B: email).
// Titles like Ms., Mr. and sir don't matter. Not you: you send the email anyway.
function teacherEmail(name) {
  const words = (s) => " " + s.toLowerCase().replace(/[^a-z]+/g, " ")
    .replace(/\b(ms|mr|mrs|miss|sir|maam|ma am|madam|dr|teacher)\b/g, " ").replace(/\s+/g, " ").trim() + " ";
  const field = words(name || "");
  if (!field.trim()) return "";
  const tab = socialSheet().getSheetByName("Teachers");
  if (!tab) return "";
  const me = Session.getEffectiveUser().getEmail().toLowerCase();
  for (const [names, email] of tab.getDataRange().getValues().slice(1)) {
    const e = String(email).trim().toLowerCase();
    if (!e.endsWith("@" + SCHOOL_DOMAIN) || e === me) continue;
    if (String(names).split(",").some((n) => words(n).trim() && field.includes(words(n)))) return e;
  }
  return "";
}

// The student's address, project and first name, from a form submission that has a school email.
function submission(thread) {
  const msg = thread.getMessages()[0];
  const m = msg.getSubject().indexOf(SUBJECT + ":") === 0 && msg.getPlainBody().replace(/\r/g, "")
    .match(/^School email:\n([^\s@,;]+@[^\s@,;]+)\n\nProject name:\n(.+)\n\nStudent name:\n(\S+)/);
  if (!m || !m[1].toLowerCase().endsWith("@" + SCHOOL_DOMAIN) || /^TEST /.test(m[2])) return {};
  return { to: m[1], title: m[2], first: m[3] };
}

function sendLive(d) {
  const key = PropertiesService.getScriptProperties().getProperty("PHOTO_KEY");
  if (!key || d.key !== key) return { ok: false, error: "Not allowed" };
  const to = String(d.liveEmail).trim();
  if (!/^[^\s@,;]+@[^\s@,;]+$/.test(to) || !to.toLowerCase().endsWith("@" + SCHOOL_DOMAIN))
    return { ok: false, error: "Not a school email" };
  // Optional: a teacher to copy in (school addresses only).
  const cc = d.cc ? String(d.cc).trim() : "";
  if (cc && (!/^[^\s@,;]+@[^\s@,;]+$/.test(cc) || !cc.toLowerCase().endsWith("@" + SCHOOL_DOMAIN)))
    return { ok: false, error: "CC is not a school email" };
  const projects = liveProjects(fetchText(PROJECTS_CSV));
  const p = projects.find((x) => x.id === d.project);
  if (!p) return { ok: false, error: "Project not on the site: " + d.project };
  if (d.dryRun) return { ok: true, dryRun: true, to, cc: liveCc(to, p, cc), hello: p.first }; // nothing is sent
  mailLive(to, p, projects, cc);
  return { ok: true };
}

// Sends the newest project's email to you.
function testLive() {
  const projects = liveProjects(fetchText(PROJECTS_CSV));
  mailLive(Session.getEffectiveUser().getEmail(), projects[projects.length - 1], projects);
}

// Copy in the project's teacher (and any extra school address given), never the student twice.
function liveCc(to, p, extra) {
  return [...new Set([extra, teacherEmail(p.teacher)].filter((e) => e && e.toLowerCase() !== to.toLowerCase()))].join(",");
}

function mailLive(to, p, projects, extra) {
  const cc = liveCc(to, p, extra);
  MailApp.sendEmail({
    to,
    ...(cc ? { cc } : {}),
    subject: `${p.title} is live on Bricolage`,
    body: `Hey ${p.first},\n\nYour ${nth(p, projects)} project is live. Thank you for sharing it with us. ` +
      `It looks so cool, you'd think a designer made it. And one did: you.\n\n` +
      `Here's your link. Show it off:\n${p.link}\n\n` +
      "Show some love to your project and your friends' too: like it, leave a comment and follow your fellow creators.\n\n" +
      "Identify. Solve. Learn.\n\nBest regards,\nDev from the Design Team",
    htmlBody: liveHtml(fetchText(SITE + "email/live.html?v=" + Date.now()), p, projects),
  });
}

function fetchText(url) {
  return UrlFetchApp.fetch(url).getContentText();
}

// The projects on the site, in sheet order. Ids are made the same way as in js/sheet.js.
function liveProjects(csv) {
  const [header, ...rows] = Utilities.parseCsv(csv);
  const names = header.map((h) => h.trim().toLowerCase());
  const col = (r, start) => (r[names.findIndex((n) => n.startsWith(start))] || "").trim();
  const used = new Set();
  return rows.filter((r) => col(r, "show").toLowerCase() === "yes" && col(r, "project name")).map((r) => {
    const title = col(r, "project name");
    let id = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    for (let n = 2; used.has(id); n++) id = id.replace(/-\d+$/, "") + "-" + n;
    used.add(id);
    const photo = col(r, "images").split(/[,\n]/).map((s) => s.trim()).find((s) => !/\.(mp4|m4v|mov|webm)$/i.test(s)) || "";
    const student = col(r, "student name");
    const group = /,|&|\band\b/i.test(student); // a group project: greet them all
    return { id, title, student, first: group ? student : student.split(" ")[0], teacher: col(r, "teacher"),
      grade: col(r, "grade") + col(r, "section"),
      link: SITE + "#project/" + id, photo: /^https?:/.test(photo) ? photo : SITE + encodeURI(photo) };
  });
}

// "first" for a student's first project on the site, "new" after that.
function nth(p, projects) {
  return projects.filter((x) => x.student === p.student && x.grade === p.grade).length < 2 ? "first" : "new";
}

function liveHtml(template, p, projects) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const fill = (html, x) => html.replace(/{{([A-Z0-9]+)}}/g, (m, k) => (k in x ? x[k] : m));
  const words = (x) => ({ PROJECT: esc(x.title), STUDENT: esc(x.student), FIRST: esc(x.first),
    GRADE: esc(x.grade).replace(" ", "&nbsp;"), LINK: esc(x.link), PHOTO: esc(x.photo) });

  const tile = template.match(/<!--TILE([\s\S]*?)TILE-->/)[1].trim();
  const cols = ["", "", ""];
  projects.slice(-9).reverse().forEach((x, i) => { cols[i % 3] += fill(tile, words(x)); });

  // The notes (comments) in the template aren't sent, except the Outlook ones.
  const page = template.replace(/<!--(?!\[if)[\s\S]*?-->/g, "").trim();
  return fill(page, Object.assign(words(p),
    { NTH: nth(p, projects), COUNT: projects.length, COL1: cols[0], COL2: cols[1], COL3: cols[2] }));
}

/* ===== Likes, comments, nominations and follows =====
  The project pop-up on the site (js/social.js) sends these. Students sign in with their
  school Google account; only accounts on SCHOOL_DOMAIN are accepted.
  Everything is saved in the "Bricolage likes, comments & follows" sheet in your Drive, one tab each.
  Comments and follow requests stay hidden until you tick their "Approved" box in that sheet
  (you get an email for each one). Untick it to hide it again; delete the row to remove it.

  Set up once:
    1. Fill in CLIENT_ID and SCHOOL_DOMAIN below (CLIENT_ID is the same one as in js/social.js).
    2. Pick "setupSocial" in the function menu at the top and click Run. Allow the permissions
       Google asks for: it makes the sheet and prints its link in the log.
    3. Deploy → Manage deployments → edit (pencil) → Version: "New version" → Deploy.
*/
const CLIENT_ID = "133690369218-jthoqki5lhiprkklo2mauedr2ik14gon.apps.googleusercontent.com";  // Google sign-in client ID, same as in js/social.js
const SCHOOL_DOMAIN = "sis.edu.in";  // the part after @ in school email addresses, e.g. "school.edu.in"

const TABS = {
  Likes: ["Time", "Project", "Email", "Name"],
  Nominations: ["Time", "Project", "Email", "Name"],
  Comments: ["Time", "Project", "Email", "Name", "Comment", "Approved"],
  Follows: ["Time", "Student", "Email", "Name", "Approved"],
};

function setupSocial() {
  console.log("Likes, comments & follows sheet: " + socialSheet().getUrl());
}

function social(d) {
  const user = d.token ? signedIn(d.token) : null;
  const ss = socialSheet();
  if (d.action !== "load") {
    if (!user) return { ok: false, error: "Please sign in with your school Google account." };
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const err = change(ss, d, user);
      if (err) return { ok: false, error: err };
    } finally {
      lock.releaseLock();
    }
  }
  const out = Object.assign({ ok: true }, summary(ss, user));
  if (user && d.stay && !String(d.token).startsWith("stay.")) out.stay = stayToken(user);
  return out;
}

// One change from a signed-in student. Returns an error message, or nothing if it worked.
function change(ss, d, user) {
  const project = plain(String(d.project || "").slice(0, 100));
  const student = plain(String(d.student || "").trim().slice(0, 80));
  if (d.action === "like" || d.action === "nominate") {
    if (!project) return "Missing project";
    toggle(ss.getSheetByName(d.action === "like" ? "Likes" : "Nominations"), project, user);
    return;
  }
  if (d.action === "follow") {
    if (!student) return "Missing student";
    const added = toggle(ss.getSheetByName("Follows"), student, user, [false]);
    if (added) notify("follow request", `${user.name} (${user.email}) wants to follow ${student}.`);
    return;
  }
  if (d.action === "comment") {
    const text = plain(String(d.text || "").trim().slice(0, 500));
    if (!project || !text) return "Write a comment first.";
    const sheet = ss.getSheetByName("Comments");
    sheet.appendRow([new Date(), project, user.email, user.name, text, false]);
    sheet.getRange(sheet.getLastRow(), 6).insertCheckboxes();
    notify("new comment", `${user.name} (${user.email}) commented on "${project}":\n\n${text}`);
    return;
  }
  return "Unknown action";
}

// The goodbye popup (js/feedback.js): one row per answer in the "Feedback" tab, no email.
function saveFeedback(f) {
  const get = (k, max) => plain(String(f[k] || "").trim().slice(0, max));
  if (!get("liked", 40)) return { ok: false, error: "Missing answer" };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = socialSheet();
    let sheet = ss.getSheetByName("Feedback");
    if (!sheet) {
      sheet = ss.insertSheet("Feedback");
      sheet.appendRow(["Time", "Name", "Liked the site?", "Feedback"]);
      sheet.getRange(1, 1, 1, 4).setFontWeight("bold");
      sheet.setFrozenRows(1);
    }
    sheet.appendRow([new Date(), get("name", 60), get("liked", 40), get("text", 600)]);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

// Adds the student's row for this key, or removes it if it's already there (like / unlike).
// Returns true if a row was added. `extra` = more columns, an "Approved" checkbox last.
function toggle(sheet, key, user, extra) {
  const values = sheet.getDataRange().getValues();
  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][1]) === key && values[i][2] === user.email) { sheet.deleteRow(i + 1); return false; }
  }
  sheet.appendRow([new Date(), key, user.email, user.name].concat(extra || []));
  if (extra) sheet.getRange(sheet.getLastRow(), 4 + extra.length).insertCheckboxes();
  return true;
}

// Counts for every project, approved comments, and what the signed-in student has done.
function summary(ss, user) {
  const rows = (name) => ss.getSheetByName(name).getDataRange().getValues().slice(1);
  const me = (email) => user && email === user.email;
  const out = { likes: {}, nominations: {}, comments: {}, followers: {},
    user: user ? { name: user.name } : null, mine: { likes: [], nominations: [], follows: {} } };

  ["Likes", "Nominations"].forEach((tab) => {
    const key = tab.toLowerCase();
    rows(tab).forEach(([, project, email]) => {
      out[key][project] = (out[key][project] || 0) + 1;
      if (me(email)) out.mine[key].push(project);
    });
  });
  // Students see their own comments while they wait for approval; nobody else does.
  rows("Comments").forEach(([time, project, email, name, text, approved]) => {
    if (approved !== true && !me(email)) return;
    (out.comments[project] = out.comments[project] || [])
      .push({ name, text, time: new Date(time).getTime(), pending: approved !== true });
  });
  rows("Follows").forEach(([, student, email, , approved]) => {
    if (approved === true) out.followers[student] = (out.followers[student] || 0) + 1;
    if (me(email)) out.mine.follows[student] = approved === true ? "following" : "requested";
  });
  return out;
}

// "Keep me signed in": after a Google sign-in the student's browser gets a token from us that works for
// STAY_DAYS. It's signed with a secret kept in this script, so it can't be made up or changed.
// To sign everyone out: Project Settings → Script properties → delete STAY_SECRET.
const STAY_DAYS = 90;

function stayToken(user) {
  const exp = Math.floor(Date.now() / 1000) + STAY_DAYS * 86400;
  const body = Utilities.base64EncodeWebSafe(JSON.stringify(Object.assign({ exp }, user)), Utilities.Charset.UTF_8);
  return ["stay", body, staySign(body)].join(".");
}

function staySign(body) {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("STAY_SECRET")) props.setProperty("STAY_SECRET", Utilities.getUuid() + Utilities.getUuid());
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(body, props.getProperty("STAY_SECRET")));
}

// Returns { email, name } for one of our own tokens that is genuine and hasn't run out, else null.
function stayedIn(token) {
  const [, body, sign] = token.split(".");
  if (!body || sign !== staySign(body)) return null;
  const { exp, email, name } = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(body)).getDataAsString("UTF-8"));
  return exp * 1000 > Date.now() ? { email, name } : null;
}

// Checks the Google sign-in token with Google. Returns { email, name } for a school account, else null.
function signedIn(token) {
  if (!CLIENT_ID || !SCHOOL_DOMAIN) return null;
  if (String(token).startsWith("stay.")) return stayedIn(String(token));
  const cache = CacheService.getScriptCache();
  const key = "t" + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token)));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  const res = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(token),
    { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null; // expired or not a real Google token
  const t = JSON.parse(res.getContentText());
  if (t.aud !== CLIENT_ID || String(t.email_verified) !== "true" || t.hd !== SCHOOL_DOMAIN) return null;

  // Shown on the site as first name + initial, like the students' names on projects.
  const first = t.given_name || String(t.name || "Student").split(" ")[0];
  const user = { email: t.email.toLowerCase(), name: first + (t.family_name ? " " + t.family_name[0] + "." : "") };
  const seconds = Math.floor(Number(t.exp) - Date.now() / 1000);
  if (seconds > 0) cache.put(key, JSON.stringify(user), Math.min(seconds, 21600));
  return user;
}

function socialSheet() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty("SOCIAL_SHEET_ID");
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.create("Bricolage likes, comments & follows");
  Object.keys(TABS).forEach((name, i) => {
    const sheet = i === 0 ? ss.getSheets()[0].setName(name) : ss.insertSheet(name);
    sheet.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]).setFontWeight("bold");
    sheet.setFrozenRows(1);
  });
  props.setProperty("SOCIAL_SHEET_ID", ss.getId());
  return ss;
}

// Text starting with = + - @ would turn into a formula in the sheet; a leading ' keeps it plain text.
function plain(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function notify(what, text) {
  try {
    MailApp.sendEmail({
      to: Session.getEffectiveUser().getEmail(),
      subject: `Bricolage: ${what} to approve`,
      body: `${text}\n\nTo approve it, tick its "Approved" box in the sheet:\n${socialSheet().getUrl()}`,
      name: "Bricolage website",
    });
  } catch (err) {
    console.warn(err); // never block a comment or follow over this
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
