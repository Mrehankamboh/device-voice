const root = document.documentElement;
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

if (!reduce) root.classList.add("motion");

/* ---------- Split headings into words ---------- */
function splitInto(target, node, state, grad) {
  for (const child of [...node.childNodes]) {
    if (child.nodeName === "BR") {
      target.appendChild(document.createElement("br"));
      continue;
    }
    if (child.nodeType === Node.ELEMENT_NODE) {
      splitInto(target, child, state, grad || child.classList.contains("grad"));
      continue;
    }
    for (const part of (child.textContent || "").split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        target.appendChild(document.createTextNode(" "));
        continue;
      }
      const word = document.createElement("span");
      word.className = "word";
      word.setAttribute("aria-hidden", "true");
      const inner = document.createElement("span");
      inner.textContent = part;
      if (grad) inner.className = "grad";
      inner.style.transitionDelay = Math.min(state.index * 55, 600) + "ms";
      word.appendChild(inner);
      target.appendChild(word);
      state.index += 1;
    }
  }
}

document.querySelectorAll("[data-split]").forEach((el) => {
  const copy = el.cloneNode(true);
  copy.querySelectorAll("br").forEach((br) => br.replaceWith(" "));
  const label = copy.textContent.replace(/\s+/g, " ").trim();
  const holder = document.createDocumentFragment();
  splitInto(holder, el, { index: 0 }, false);
  el.textContent = "";
  el.appendChild(holder);
  el.setAttribute("aria-label", label);
});

/* ---------- Loader ---------- */
const loader = document.getElementById("loader");
const started = performance.now();

function openPage() {
  document.body.classList.add("is-ready");
  document.body.classList.remove("is-loading");
  if (!loader) return;
  loader.classList.add("done");
  window.setTimeout(() => loader.classList.add("gone"), 1300);
}

if (reduce || !loader) {
  if (loader) loader.classList.add("gone");
  document.body.classList.add("is-ready");
} else {
  document.body.classList.add("is-loading");
  let opened = false;
  const finish = () => {
    if (opened) return;
    opened = true;
    const wait = Math.max(0, 1150 - (performance.now() - started));
    window.setTimeout(openPage, wait);
  };
  if (document.readyState === "complete") finish();
  else window.addEventListener("load", finish, { once: true });
  window.setTimeout(finish, 2600);
}

/* ---------- Reveal on scroll ---------- */
const revealTargets = [...document.querySelectorAll(".reveal, [data-split], [data-rise], .start-steps")].filter(
  (node) => !node.closest(".hero"),
);

function reveal(node) {
  node.classList.add("in");
  if (node.classList.contains("start-steps")) node.classList.add("drawn");
}

if (reduce || !("IntersectionObserver" in window)) {
  revealTargets.forEach(reveal);
} else {
  const revealer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting || entry.boundingClientRect.top < 0) {
          reveal(entry.target);
          revealer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.08, rootMargin: "0px 0px -6% 0px" },
  );
  revealTargets.forEach((node) => revealer.observe(node));

  // A jump to an anchor (or a reload half way down) should never leave passed sections hidden.
  const sweep = () => {
    const limit = window.innerHeight * 0.94;
    for (const node of revealTargets) {
      if (node.classList.contains("in")) continue;
      if (node.getBoundingClientRect().top < limit) {
        reveal(node);
        revealer.unobserve(node);
      }
    }
  };
  window.addEventListener("hashchange", () => window.setTimeout(sweep, 700));
  window.addEventListener("load", () => window.setTimeout(sweep, 200));
  let sweepTimer = 0;
  window.addEventListener(
    "scroll",
    () => {
      window.clearTimeout(sweepTimer);
      sweepTimer = window.setTimeout(sweep, 160);
    },
    { passive: true },
  );
}

/* ---------- Header, progress, active section ---------- */
const header = document.getElementById("site-header");
const progress = document.getElementById("scroll-progress");
const nav = document.getElementById("site-nav");
const indicator = document.getElementById("nav-indicator");
const navLinks = [...nav.querySelectorAll("a")];
const sections = navLinks.map((link) => document.querySelector(link.getAttribute("href"))).filter(Boolean);

function moveIndicator(link) {
  if (!indicator) return;
  if (!link) {
    indicator.style.opacity = "0";
    return;
  }
  indicator.style.opacity = "1";
  indicator.style.width = link.offsetWidth + "px";
  indicator.style.transform = `translateX(${link.offsetLeft}px)`;
}

let ticking = false;
function onScroll() {
  ticking = false;
  const y = window.scrollY;
  const max = document.documentElement.scrollHeight - window.innerHeight;
  progress.style.setProperty("--p", max > 0 ? String(Math.min(1, y / max)) : "0");
  header.classList.toggle("scrolled", y > 24);

  let current = null;
  const line = window.innerHeight * 0.35;
  for (const section of sections) {
    const box = section.getBoundingClientRect();
    if (box.top <= line && box.bottom > line) current = section;
  }
  navLinks.forEach((link) => {
    const on = current && link.getAttribute("href") === "#" + current.id;
    link.classList.toggle("active", Boolean(on));
    if (on) moveIndicator(link);
  });
  if (!current) moveIndicator(null);
}

window.addEventListener(
  "scroll",
  () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(onScroll);
    }
  },
  { passive: true },
);
window.addEventListener("resize", onScroll);
onScroll();

/* ---------- Mobile menu ---------- */
const menuBtn = document.getElementById("menu-btn");
const menuLabel = menuBtn.querySelector(".menu-label");

function setMenu(open) {
  nav.classList.toggle("open", open);
  header.classList.toggle("menu-open", open);
  menuBtn.setAttribute("aria-expanded", String(open));
  if (menuLabel) menuLabel.textContent = open ? "Close" : "Menu";
}

menuBtn.addEventListener("click", () => setMenu(!nav.classList.contains("open")));
nav.addEventListener("click", (event) => {
  if (event.target instanceof HTMLAnchorElement) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setMenu(false);
});

/* ---------- How it works: scroll-driven stage ---------- */
const howLive = document.getElementById("how-live");
const howNote = document.getElementById("how-live-note");
const howSteps = [...document.querySelectorAll(".how-step")];
const howRail = document.querySelector(".how-steps");
let typing = 0;

function typeText(el, text) {
  window.clearInterval(typing);
  if (reduce) {
    el.textContent = text;
    return;
  }
  let shown = 0;
  el.textContent = "";
  typing = window.setInterval(() => {
    shown += 1;
    el.textContent = text.slice(0, shown);
    if (shown >= text.length) window.clearInterval(typing);
  }, 38);
}

function setHowStep(step, index) {
  howSteps.forEach((item) => item.classList.toggle("active", item === step));
  if (howRail) howRail.style.setProperty("--progress", String((index + 1) / howSteps.length));
  const nextLive = step.dataset.live || "";
  if (!howLive || howLive.dataset.current === nextLive) return;
  howLive.dataset.current = nextLive;
  typeText(howLive, nextLive);
  howNote.classList.add("swap");
  window.setTimeout(() => {
    howNote.textContent = step.dataset.note || "";
    howNote.classList.remove("swap");
  }, 200);
}

if (howSteps.length) {
  setHowStep(howSteps[0], 0);
  const watcher = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!visible) return;
      const index = howSteps.indexOf(visible.target);
      if (index >= 0) setHowStep(visible.target, index);
    },
    { threshold: [0.4, 0.7], rootMargin: "-20% 0px -30% 0px" },
  );
  howSteps.forEach((step) => watcher.observe(step));
}

/* ---------- FAQ: smooth accordion ---------- */
const faqItems = [...document.querySelectorAll(".faq-list details")];

function animateDetails(item, open) {
  const body = item.querySelector(".faq-body");
  if (!body || reduce) {
    item.open = open;
    return;
  }
  if (item._anim) item._anim.cancel();
  if (open) {
    item.open = true;
    const height = body.scrollHeight;
    item._anim = body.animate(
      [{ height: "0px", opacity: 0 }, { height: height + "px", opacity: 1 }],
      { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  } else {
    const height = body.scrollHeight;
    item._anim = body.animate(
      [{ height: height + "px", opacity: 1 }, { height: "0px", opacity: 0 }],
      { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    item._anim.onfinish = () => {
      item.open = false;
    };
  }
}

faqItems.forEach((item) => {
  item.querySelector("summary").addEventListener("click", (event) => {
    event.preventDefault();
    const opening = !item.open;
    if (opening) faqItems.forEach((other) => other !== item && other.open && animateDetails(other, false));
    animateDetails(item, opening);
  });
});

/* ---------- Pointer effects ---------- */
/* ---------- Liquid layer for buttons ---------- */
document.querySelectorAll(".btn").forEach((button) => {
  const liquid = document.createElement("span");
  liquid.className = "btn-liquid";
  liquid.setAttribute("aria-hidden", "true");
  button.prepend(liquid);
});

if (finePointer && !reduce) {
  document.querySelectorAll(".card, .start-step").forEach((card) => {
    card.addEventListener("pointermove", (event) => {
      const box = card.getBoundingClientRect();
      card.style.setProperty("--mx", event.clientX - box.left + "px");
      card.style.setProperty("--my", event.clientY - box.top + "px");
    });
  });

  // Liquid glass buttons: the liquid follows the pointer, and .magnetic ones lean toward it.
  document.querySelectorAll(".btn").forEach((button) => {
    const pull = button.classList.contains("magnetic");
    button.addEventListener("pointermove", (event) => {
      const box = button.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      button.style.setProperty("--bx", px + "px");
      button.style.setProperty("--by", py + "px");
      if (pull) {
        button.style.setProperty("--tx", (px - box.width / 2) * 0.18 + "px");
        button.style.setProperty("--ty", (py - box.height / 2) * 0.3 + "px");
      }
    });
    button.addEventListener("pointerleave", () => {
      button.style.removeProperty("--tx");
      button.style.removeProperty("--ty");
    });
  });

  const heroVisual = document.getElementById("hero-visual");
  const layers = heroVisual ? [...heroVisual.querySelectorAll("[data-depth]")] : [];
  const hero = document.getElementById("hero");
  if (hero && layers.length) {
    hero.addEventListener("pointermove", (event) => {
      const x = event.clientX / window.innerWidth - 0.5;
      const y = event.clientY / window.innerHeight - 0.5;
      layers.forEach((layer) => {
        const depth = Number(layer.dataset.depth || 0);
        layer.style.transform = `translate3d(${-x * depth}px, ${-y * depth}px, 0)`;
      });
    });
    hero.addEventListener("pointerleave", () => layers.forEach((layer) => (layer.style.transform = "")));
  }
}

/* ---------- Orb canvases ---------- */
const paths = [
  { rx: 0.55, ry: 0.18, tilt: 0.1, c: "80,235,255" },
  { rx: 0.38, ry: 0.42, tilt: -0.22, c: "190,140,255" },
  { rx: 0.22, ry: 0.5, tilt: 0.05, c: "140,210,255" },
];

const orbs = [];

function mountOrb(canvas) {
  const size = Number(canvas.dataset.orb || 148);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const mark = canvas.classList.contains("orb-mark");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const tall = mark ? size : Math.round(size * 1.28);
  canvas.width = size * dpr;
  canvas.height = tall * dpr;
  canvas.style.width = size + "px";
  canvas.style.height = tall + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const scale = size / 148;
  const orb = { canvas, visible: true, frame: 0 };

  const draw = (now) => {
    orb.frame = 0;
    const t = now / 1000;
    const cx = size / 2;
    const cy = mark ? size / 2 : size * 0.46;
    const r = size * 0.38;
    ctx.clearRect(0, 0, size, tall);
    if (!mark) {
      const glowY = cy + r * 1.08;
      ctx.save();
      ctx.translate(cx, glowY);
      ctx.scale(1.45, 0.38);
      const floor = ctx.createRadialGradient(0, 0, r * 0.05, 0, 0, r * 0.95);
      floor.addColorStop(0, "rgba(198,156,255,0.62)");
      floor.addColorStop(0.4, "rgba(132,96,255,0.24)");
      floor.addColorStop(1, "rgba(90,70,180,0)");
      ctx.fillStyle = floor;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.95, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const halo = ctx.createRadialGradient(cx, cy, r * 0.7, cx, cy, r * 1.35);
      halo.addColorStop(0, "rgba(150,120,255,0.16)");
      halo.addColorStop(1, "rgba(150,120,255,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.35, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    const glass = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.42, r * 0.04, cx, cy, r);
    glass.addColorStop(0, "rgba(255,255,255,0.12)");
    glass.addColorStop(0.5, "rgba(18,10,40,0.2)");
    glass.addColorStop(1, "rgba(130,80,200,0.28)");
    ctx.fillStyle = glass;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    const spin = t * 0.12;
    paths.forEach((path, p) => {
      ctx.beginPath();
      for (let i = 0; i <= 80; i += 1) {
        const a = (i / 80) * Math.PI * 2;
        const tilt = path.tilt + Math.sin(spin + p) * 0.04;
        const x = cx + Math.cos(a) * r * path.rx;
        const y = cy + Math.sin(a) * r * path.ry + Math.cos(a) * r * tilt;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = "rgba(" + path.c + ",0.88)";
      ctx.lineWidth = 1.35 * scale;
      ctx.stroke();
    });
    const pulse = 1 + Math.sin(t * 2.2) * 0.08;
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 0.18 * pulse);
    core.addColorStop(0, "rgba(235,250,255,0.95)");
    core.addColorStop(1, "rgba(160,220,255,0)");
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.18 * pulse, 0, Math.PI * 2);
    ctx.fill();
    for (let n = 0; n < 9; n += 1) {
      const path = paths[n % 3];
      const a = t * 0.9 + n * 0.7;
      const x = cx + Math.cos(a) * r * path.rx;
      const y = cy + Math.sin(a) * r * path.ry + Math.cos(a) * r * path.tilt;
      ctx.fillStyle = "rgba(" + path.c + ",0.95)";
      ctx.beginPath();
      ctx.arc(x, y, 2.6 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(220,210,255,0.85)";
    ctx.lineWidth = 1.4 * scale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - r * 0.08, cy - r * 0.12, r * 0.72, Math.PI * 1.18, Math.PI * 1.5);
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1.5 * scale;
    ctx.stroke();
    if (!reduce && orb.visible && !document.hidden) orb.frame = requestAnimationFrame(draw);
  };

  orb.draw = draw;
  orbs.push(orb);
  orb.frame = requestAnimationFrame(draw);
}

document.querySelectorAll("canvas[data-orb]").forEach(mountOrb);

// Only animate orbs that are on screen.
if ("IntersectionObserver" in window && !reduce) {
  const orbWatch = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const orb = orbs.find((item) => item.canvas === entry.target);
      if (!orb) continue;
      orb.visible = entry.isIntersecting;
      if (orb.visible && !orb.frame) orb.frame = requestAnimationFrame(orb.draw);
    }
  });
  orbs.forEach((orb) => orbWatch.observe(orb.canvas));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    orbs.forEach((orb) => {
      if (orb.visible && !orb.frame) orb.frame = requestAnimationFrame(orb.draw);
    });
  });
}
