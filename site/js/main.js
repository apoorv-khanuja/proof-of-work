// The page shell: loads each lab when it comes near the screen, and keeps the top bar in
// step with where the reader is. Chapters work as plain text before any of this runs.

import { el } from "./ui/dom.js";

const LABS = ["hero", "hash", "header", "target", "mine", "retarget", "race", "energy", "grid", "finale"];

/**
 * Starts a lab once. A lab is a module in js/labs/ that exports init(root). One that fails
 * leaves a note with a button that tries again.
 */
async function startLab(root) {
  const name = root.dataset.lab;
  if (!LABS.includes(name) || root.dataset.labState) return;
  root.dataset.labState = "loading";
  const failed = root.querySelector("[data-lab-failed]");
  try {
    // Some browsers remember a failed import, so a retry asks for a new address.
    const lab = await import(`./labs/${name}.js${failed ? `?retry=${Date.now()}` : ""}`);
    await lab.init(root);
    root.dataset.labState = "ready";
    if (failed?.contains(document.activeElement)) {
      root.tabIndex = -1;
      root.focus({ preventScroll: true });
    }
    failed?.remove();
  } catch (error) {
    root.dataset.labState = "failed";
    console.error(`Lab "${name}" did not start`, error);
    if (!failed) root.append(failureNote(root));
  }
}

function failureNote(root) {
  const button = el("button", { type: "button", class: "btn btn--small", text: "Try again" });
  button.addEventListener("click", () => {
    if (root.dataset.labState !== "failed") return;
    delete root.dataset.labState;
    startLab(root);
  });
  const text = "This part did not load. The text around it still tells the whole story.";
  return el("div", { class: "stage__row", role: "status", "data-lab-failed": true }, [
    el("p", { class: "stage__note", text }),
    button,
  ]);
}

function watchLabs() {
  const roots = document.querySelectorAll("[data-lab]");
  for (const root of roots) {
    // A name for the lab, so focus that lands on it after "Try again" says where it is.
    const title = root.closest("section")?.querySelector("h1, h2")?.textContent.trim();
    if (!title) continue;
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", title);
  }
  if (!("IntersectionObserver" in window)) {
    roots.forEach(startLab);
    return;
  }
  const seen = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        seen.unobserve(entry.target);
        startLab(entry.target);
      }
    },
    { rootMargin: "800px 0px" },
  );
  roots.forEach((root) => seen.observe(root));
}

function watchChapters() {
  const where = document.querySelector(".bar [data-where]");
  const progress = document.querySelector("[data-progress]");
  const toc = document.querySelector("[data-toc]");
  const links = new Map(
    [...document.querySelectorAll("[data-nav]")].map((a) => [a.dataset.nav, a]),
  );
  const chapters = [...document.querySelectorAll(".chapter[id]")];
  const end = document.querySelector(".finale");

  let current = "";
  const setCurrent = (id) => {
    if (id === current) return;
    current = id;
    for (const [key, link] of links) {
      if (key === id) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    const index = chapters.findIndex((c) => c.id === id);
    const title = index >= 0 ? links.get(id)?.querySelector(".toc__name")?.textContent : "";
    // "3 of 8 · The target", or "3 · The target" on a phone, where the style hides the middle.
    const total = el("span", { class: "bar__of", text: ` of ${chapters.length}` });
    where?.replaceChildren(...(title ? [String(index + 1), total, ` · ${title}`] : []));
  };

  let queued = false;
  const update = () => {
    queued = false;
    const line = window.innerHeight * 0.35;
    let id = "";
    for (const chapter of chapters) {
      if (chapter.getBoundingClientRect().top <= line) id = chapter.id;
    }
    if (end && end.getBoundingClientRect().top <= line) id = ""; // past the last chapter
    setCurrent(id);
    if (progress) {
      const room = document.documentElement.scrollHeight - window.innerHeight;
      const done = room > 0 ? Math.min(1, Math.max(0, window.scrollY / room)) : 0;
      progress.style.setProperty("transform", `scaleX(${done.toFixed(4)})`);
    }
  };
  const onScroll = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  update();

  if (toc) {
    toc.addEventListener("click", (event) => {
      if (event.target.closest("a")) toc.open = false;
    });
    toc.addEventListener("focusout", (event) => {
      if (event.relatedTarget && !toc.contains(event.relatedTarget)) toc.open = false;
    });
    document.addEventListener("click", (event) => {
      if (toc.open && !toc.contains(event.target)) toc.open = false;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && toc.open) {
        toc.open = false;
        toc.querySelector("summary")?.focus();
      }
    });
  }
}

/** On paper nothing can be opened, so the sources are open while the page prints. */
function openSourcesToPrint() {
  let opened = [];
  window.addEventListener("beforeprint", () => {
    const closed = [...document.querySelectorAll("main details:not([open])")];
    opened.push(...closed);
    for (const details of closed) details.open = true;
  });
  window.addEventListener("afterprint", () => {
    for (const details of opened) details.open = false;
    opened = [];
  });
}

/** A page opened at a chapter link starts there at once; only later moves glide. */
function glideAfterLoad() {
  const settle = () => setTimeout(() => document.documentElement.classList.add("is-settled"), 300);
  if (document.readyState === "complete") settle();
  else window.addEventListener("load", settle, { once: true });
}

watchLabs();
watchChapters();
openSourcesToPrint();
glideAfterLoad();
