/* The 404's falling sky (round 3 mock, #192). Paints the star bands onto the six
   canvases and starts the fall; carried from the app's gravity-well.js and
   +error.svelte (commit 095a4c445). Without this file, or with reduced motion,
   the page keeps the still sky that is already in its HTML. */
(function () {
  "use strict";
  var infall = document.querySelector(".infall");
  if (!infall || !window.matchMedia || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  /* Park-Miller, the app's seed: the first three bands of each layer are the
     ones the still sky in the HTML was drawn from (build.mjs). */
  var s = 4040404 % 2147483647;
  function rng() { return (s = (s * 48271) % 2147483647) / 2147483647; }
  function band(n, place) {
    var made = 0;
    while (made < n) {
      var r = 450 * Math.exp(rng() * Math.log(1100 / 450));
      var w = r < 560 ? (r - 450) / 110 : r > 900 ? (1100 - r) / 200 : 1;
      if (rng() > w) continue;
      var a = rng() * Math.PI * 2;
      place(r * Math.cos(a), r * Math.sin(a));
      made++;
    }
  }
  function farBand() {
    var stars = [];
    band(150, function (x, y) {
      stars.push({ x: x, y: y, r: 0.35 + rng() * 0.65, o: 0.1 + rng() * 0.28 });
      if (rng() < 0.14) rng();
    });
    return stars;
  }
  function nearBand() {
    var stars = [];
    band(36, function (x, y) {
      var r = 0.9 + rng() * 0.9;
      stars.push({ x: x, y: y, r: r, o: 0.4 + rng() * 0.4 });
      if (rng() < 0.28) rng();
    });
    return stars;
  }
  var first = { far: [farBand(), farBand(), farBand()], near: [nearBand(), nearBand(), nearBand()] };

  var showing = new WeakMap();
  function paintCopy(c, side) {
    var near = c.classList.contains("fall-near");
    var stars = showing.get(c);
    if (!stars) showing.set(c, (stars = near ? nearBand() : farBand()));
    c.width = side;
    c.height = side;
    var ctx = c.getContext("2d");
    ctx.setTransform(side / 2200, 0, 0, side / 2200, side / 2, side / 2);
    for (var i = 0; i < stars.length; i++) {
      var st = stars[i];
      if (near) {
        var glow = ctx.createRadialGradient(st.x, st.y, 0, st.x, st.y, st.r * 3.6);
        glow.addColorStop(0, "rgba(232,237,255,.45)");
        glow.addColorStop(1, "rgba(232,237,255,0)");
        ctx.globalAlpha = 1;
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.r * 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = st.o;
      ctx.fillStyle = near ? "#e8edff" : "#dbe2f5";
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  var copies = [].slice.call(infall.querySelectorAll("canvas.fall"));
  copies.forEach(function (c) {
    var i = Number(c.getAttribute("data-i"));
    showing.set(c, first[c.classList.contains("fall-near") ? "near" : "far"][i]);
  });
  /* copies 1 and 2 are the ones the still sky shows; copy 0 opens unseen */
  copies.sort(function (a, b) { return (a.getAttribute("data-i") === "0") - (b.getAttribute("data-i") === "0"); });

  var side = 0, run = 0;
  function paint() {
    var mine = ++run;
    var rect = infall.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    /* at most 1024 a side: six copies are about 25 MB, not 100 at 2048, and look the same on a phone (#194 W-R3) */
    side = Math.min(1024, Math.max(1, Math.round(2200 * Math.max(rect.width / 1600, rect.height / 1000) * dpr)));
    var n = 0;
    /* one copy per frame: six at once is a visible hang without a GPU */
    (function next() {
      if (mine !== run) return;
      if (n === copies.length) { infall.classList.add("live"); return; }
      paintCopy(copies[n++], side);
      requestAnimationFrame(next);
    })();
  }
  /* fresh stars each time a copy wraps unseen, so the field never repeats */
  infall.addEventListener("animationiteration", function (e) {
    var c = e.target;
    if (e.animationName === "infall" && c.classList && c.classList.contains("fall")) { showing.delete(c); paintCopy(c, side); }
  });
  var t;
  window.addEventListener("resize", function () { clearTimeout(t); t = setTimeout(paint, 200); });
  paint();
})();
