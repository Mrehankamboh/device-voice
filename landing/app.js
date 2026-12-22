const veil = document.getElementById("veil");
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const howLive = document.getElementById("how-live");
const howNote = document.getElementById("how-live-note");
const howSteps = [...document.querySelectorAll(".how-step")];
const howRail = document.querySelector(".how-steps");

if (!reduce) document.documentElement.classList.add("motion");

function splitText(el) {
  const nodes = [...el.childNodes];
  el.textContent = "";
  let index = 0;
  for (const node of nodes) {
    if (node.nodeName === "BR") {
      el.appendChild(document.createElement("br"));
      continue;
    }
    const parts = (node.textContent || "").split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        el.appendChild(document.createTextNode(" "));
        continue;
      }
      const word = document.createElement("span");
      word.className = "word";
      const inner = document.createElement("span");
      inner.textContent = part;
      inner.style.transitionDelay = Math.min(index * 42, 420) + "ms";
      word.appendChild(inner);
      el.appendChild(word);
      index += 1;
    }
  }
}

document.querySelectorAll("[data-split]").forEach(splitText);

function markIn(node) {
  node.classList.add("in");
}

const reveals = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) markIn(entry.target);
    }
  },
  { threshold: 0.16, rootMargin: "0px 0px -8% 0px" },
);

document.querySelectorAll(".reveal, [data-split], [data-rise], .how-step, .footer").forEach((node) => {
  if (node.closest(".hero")) return;
  reveals.observe(node);
});

function openPage() {
  veil.classList.add("leave");
  document.body.classList.add("is-ready");
}

window.setTimeout(openPage, reduce ? 0 : 1450);

function setHowStep(step, index) {
  howSteps.forEach((item) => item.classList.toggle("active", item === step));
  if (howRail) howRail.style.setProperty("--progress", String((index + 1) / howSteps.length));
  const nextLive = step.dataset.live || "";
  const nextNote = step.dataset.note || "";
  if (!howLive || howLive.textContent === nextLive) return;
  howLive.classList.add("swap");
  howNote.classList.add("swap");
  window.setTimeout(() => {
    howLive.textContent = nextLive;
    howNote.textContent = nextNote;
    howLive.classList.remove("swap");
    howNote.classList.remove("swap");
  }, 180);
}

if (howSteps.length) {
  setHowStep(howSteps[0], 0);
  const howWatch = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!visible) return;
      const index = howSteps.indexOf(visible.target);
      if (index >= 0) setHowStep(visible.target, index);
    },
    { threshold: [0.45, 0.7], rootMargin: "-18% 0px -28% 0px" },
  );
  howSteps.forEach((step) => howWatch.observe(step));
}

function bindMenu(buttonId, navId) {
  const button = document.getElementById(buttonId);
  const nav = document.getElementById(navId);
  button.addEventListener("click", () => {
    const open = !nav.classList.contains("open");
    nav.classList.toggle("open", open);
    button.setAttribute("aria-expanded", String(open));
    button.textContent = open ? "Close" : "Menu";
  });
  nav.addEventListener("click", (event) => {
    if (event.target instanceof HTMLAnchorElement) {
      nav.classList.remove("open");
      button.setAttribute("aria-expanded", "false");
      button.textContent = "Menu";
    }
  });
}

bindMenu("menu-btn", "site-nav");

const paths = [
  { rx: 0.55, ry: 0.18, tilt: 0.1, c: "80,235,255" },
  { rx: 0.38, ry: 0.42, tilt: -0.22, c: "190,140,255" },
  { rx: 0.22, ry: 0.5, tilt: 0.05, c: "140,210,255" },
];

function mountOrb(canvas) {
  const size = Number(canvas.dataset.orb || 148);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const tall = canvas.classList.contains("orb-mark") ? size : Math.round(size * 1.28);
  canvas.width = size * dpr;
  canvas.height = tall * dpr;
  canvas.style.width = size + "px";
  canvas.style.height = tall + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const scale = size / 148;

  const draw = (now) => {
    const t = now / 1000;
    const cx = size / 2;
    const cy = canvas.classList.contains("orb-mark") ? size / 2 : size * 0.46;
    const r = size * 0.38;
    ctx.clearRect(0, 0, size, tall);
    if (!canvas.classList.contains("orb-mark")) {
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
    paths.forEach((path) => {
      ctx.beginPath();
      for (let i = 0; i <= 80; i += 1) {
        const a = (i / 80) * Math.PI * 2;
        const x = cx + Math.cos(a) * r * path.rx;
        const y = cy + Math.sin(a) * r * path.ry + Math.cos(a) * r * path.tilt;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = "rgba(" + path.c + ",0.88)";
      ctx.lineWidth = 1.35 * scale;
      ctx.stroke();
    });
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 0.16);
    core.addColorStop(0, "rgba(235,250,255,0.95)");
    core.addColorStop(1, "rgba(160,220,255,0)");
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.16, 0, Math.PI * 2);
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
    if (!reduce) requestAnimationFrame(draw);
  };

  requestAnimationFrame(draw);
}

document.querySelectorAll("canvas[data-orb]").forEach(mountOrb);
