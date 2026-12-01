/*
  Submission form (submit.html).
  Photos are shrunk in the browser (a video is sent as it is), then everything is sent to the Google Apps Script
  in apps-script/submit.gs, which emails it to the design team. Nothing is saved anywhere else.
*/

// Paste the Apps Script "Web app" URL here (it ends in /exec).
const SUBMIT_URL = "https://script.google.com/macros/s/AKfycbxXl2Wk31XvgT2H4AsqqtmYTbNVsz2iVX9F7Pt5xjaEbhGKn9CmbL6LHpPEP340_zGN/exec";

(() => {
  const MAX_PHOTOS = 6;
  const MAX_SIDE = 1600; // px, longest side of each photo after shrinking
  const MAX_VIDEO = 15;  // MB, so it still fits in an email

  const form = document.getElementById("submit-form");
  const photos = document.getElementById("photos");
  const thumbs = document.getElementById("thumbs");
  const video = document.getElementById("video");
  const videoThumb = document.getElementById("video-thumb");
  const status = document.getElementById("status");
  const send = document.getElementById("send");

  // "Which subject?" is only asked when the project was made for a subject SA.
  const subjectField = document.getElementById("subject-field");
  const askSubject = (on) => {
    subjectField.hidden = !on;
    form.elements.subject.disabled = !on; // a disabled field isn't required or sent
  };
  form.addEventListener("change", (e) => {
    if (e.target.name === "studentLed") askSubject(e.target.value === "No");
  });

  const say = (msg, isError = false) => {
    status.textContent = msg;
    status.classList.toggle("form__status--error", isError);
  };

  photos.addEventListener("change", () => {
    thumbs.innerHTML = "";
    [...photos.files].slice(0, MAX_PHOTOS).forEach((f) => {
      const img = document.createElement("img");
      img.src = URL.createObjectURL(f);
      img.alt = "";
      thumbs.append(img);
    });
    say(photos.files.length > MAX_PHOTOS ? `Only the first ${MAX_PHOTOS} photos will be sent.` : "");
  });

  // A video that's too big, or that other people's browsers couldn't play, is turned down straight away.
  let checking = Promise.resolve();
  video.addEventListener("change", () => {
    videoThumb.innerHTML = "";
    const file = video.files[0];
    if (!file) return say("");
    say("Checking the video…");
    checking = checkVideo(file).then((problem) => {
      if (video.files[0] !== file) return; // another one was picked meanwhile
      say(problem, true);
      if (problem) { video.value = ""; return; }
      const v = document.createElement("video");
      v.src = URL.createObjectURL(file);
      v.muted = true;
      v.preload = "metadata";
      videoThumb.append(v);
    });
  });

  // Returns what's wrong with the video, or "" if it's fine.
  async function checkVideo(file) {
    if (!/\.(mp4|m4v|mov|webm)$/i.test(file.name)) return "The video has to be an MP4, MOV or WebM file.";
    if (file.size > MAX_VIDEO * 1e6) return `The video is ${Math.ceil(file.size / 1e6)} MB. Please trim it to ${MAX_VIDEO} MB, or paste a link to it instead.`;
    const cantPlay = "The video can't be played in every browser. Please save it as MP4 (H.264) and add it again.";
    // iPhones often record in HEVC, which many browsers can't show.
    const bytes = new TextDecoder("latin1").decode(await file.arrayBuffer());
    if (/stsd[^]{12}(hvc1|hev1)/.test(bytes)) return cantPlay;
    const url = URL.createObjectURL(file);
    const ok = await new Promise((done) => {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => done(v.videoWidth > 0);
      v.onerror = () => done(false);
      setTimeout(() => done(false), 15000);
      v.src = url;
    });
    URL.revokeObjectURL(url);
    return ok ? "" : cantPlay;
  }

  const base64 = (file) => new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(r.result.split(",")[1]);
    r.onerror = fail;
    r.readAsDataURL(file);
  });

  // Resize to MAX_SIDE and re-save as JPEG, so emails stay small.
  async function shrink(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * s);
    canvas.height = Math.round(bmp.height * s);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82).split(",")[1];
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) {
      form.reportValidity();
      const email = form.elements.email;
      return say(email.value && !email.validity.valid ? "Please use your @sis.edu.in school email." : "Please fill in the fields marked *.", true);
    }
    if (!SUBMIT_URL) return say("The form isn't switched on yet — please talk to your design facilitator.", true);

    send.disabled = true;
    try {
      const picked = video.files[0];
      await checking;
      if (picked && !video.files[0]) return; // the check turned it down and said why
      say(picked ? "Sending… a video can take a minute, so keep this page open." : "Sending…");
      const data = {};
      new FormData(form).forEach((v, k) => { if (k !== "photos" && k !== "video") data[k] = String(v).trim(); });

      const files = [...photos.files].slice(0, MAX_PHOTOS);
      try {
        data.photos = await Promise.all(files.map(shrink));
      } catch {
        throw new Error("One of the photos couldn't be read. Please use JPG or PNG photos.");
      }

      if (picked) data.video = { ext: /webm$/i.test(picked.name) ? "webm" : "mp4", data: await base64(picked) };

      // A plain-text body keeps this a "simple" request, which Apps Script accepts from any site.
      const res = await fetch(SUBMIT_URL, { method: "POST", body: JSON.stringify(data) });
      const out = await res.json();
      if (!out.ok) throw new Error(out.error || "The form couldn't be sent.");

      form.reset();
      askSubject(false);
      thumbs.innerHTML = "";
      videoThumb.innerHTML = "";
      say("Sent! The design team will check it, and it will appear on the site once it's approved.");
    } catch (err) {
      say(err.message.startsWith("One of") ? err.message : "Something went wrong — please try again in a minute.", true);
    } finally {
      send.disabled = false;
    }
  });
})();
