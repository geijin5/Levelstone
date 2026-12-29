/**
 * The script a shop's own website loads to show what's in stock. Plain browser JavaScript, built
 * here as text with the feed's address in it. On the website:
 *   <div data-levelstone-menu></div>                    a list of every item, by section
 *   <div data-levelstone-menu data-group="Ice cream">  one section
 *   data-show-sold-out="no"                             leaves sold-out items off the list
 *   <li data-levelstone-item="Vanilla">Vanilla</li>     your own menu line, marked "Sold out"
 *   data-hide-when-sold-out                             hides that line instead
 *   data-badge="none"                                   only adds the ls-sold-out class
 *   <div data-levelstone-feature></div>                 the flavor of the week, while there is one
 * It reads the feed again every two minutes.
 */
export function menuWidgetJs(feedUrl: string): string {
  return `/* Levelstone menu: shows what's in stock. ${feedUrl.replace(/\*\//g, "")} */
(function () {
  "use strict";
  var FEED = ${JSON.stringify(feedUrl)};
  var CSS = ".ls-menu{font:inherit;color:inherit}.ls-group{margin:0 0 1em}.ls-group h3{margin:0 0 .4em;font-size:1.1em}" +
    ".ls-list{list-style:none;margin:0;padding:0}.ls-item{padding:.3em 0;border-bottom:1px solid rgba(0,0,0,.08)}" +
    ".ls-sold-out{color:color-mix(in srgb,currentColor 55%,transparent)}.ls-badge{display:inline-block;margin-left:.5em;padding:.05em .5em;border-radius:1em;" +
    "background:rgb(180 35 24);color:white;font-size:.75em;font-weight:600;vertical-align:middle;font-family:system-ui,sans-serif}" +
    ".ls-feature{padding:.75em 1em;border:2px solid currentColor;border-radius:.75em}.ls-feature-label{display:block;font-size:.8em;text-transform:uppercase;letter-spacing:.05em}" +
    ".ls-feature-name{display:block;font-size:1.4em;font-weight:700}.ls-feature-note{display:block;margin-top:.25em}";
  function norm(s) { return String(s || "").replace(/\\s+/g, " ").trim().toLowerCase(); }
  function badge() { var b = document.createElement("span"); b.className = "ls-badge"; b.textContent = "Sold out"; return b; }
  function style() {
    if (document.getElementById("ls-menu-style")) return;
    var s = document.createElement("style"); s.id = "ls-menu-style"; s.textContent = CSS; document.head.appendChild(s);
  }
  function list(el, data) {
    var only = el.getAttribute("data-group"), hide = el.getAttribute("data-show-sold-out") === "no";
    var box = document.createElement("div"); box.className = "ls-menu";
    data.groups.forEach(function (g) {
      if (only && norm(only) !== norm(g.name)) return;
      var items = g.items.filter(function (i) { return i.available || !hide; });
      if (!items.length) return;
      var sec = document.createElement("div"); sec.className = "ls-group";
      if (g.name && !only) { var h = document.createElement("h3"); h.textContent = g.name; sec.appendChild(h); }
      var ul = document.createElement("ul"); ul.className = "ls-list";
      items.forEach(function (i) {
        var li = document.createElement("li"); li.className = "ls-item" + (i.available ? "" : " ls-sold-out");
        li.appendChild(document.createTextNode(i.name));
        if (!i.available) li.appendChild(badge());
        ul.appendChild(li);
      });
      sec.appendChild(ul); box.appendChild(sec);
    });
    el.replaceChildren(box);
  }
  function mark(el, stock) {
    if (!el.hasAttribute("data-ls-name")) el.setAttribute("data-ls-name", el.getAttribute("data-levelstone-item") || el.textContent);
    var key = norm(el.getAttribute("data-ls-name"));
    if (!(key in stock)) return;
    var out = !stock[key];
    el.classList.toggle("ls-sold-out", out);
    if (el.hasAttribute("data-hide-when-sold-out")) { el.style.display = out ? "none" : ""; return; }
    var b = el.querySelector(".ls-badge");
    if (out && !b && el.getAttribute("data-badge") !== "none") el.appendChild(badge());
    if (!out && b) b.parentNode.removeChild(b);
  }
  function feature(el, f) {
    if (!f) { el.replaceChildren(); el.style.display = "none"; return; }
    el.style.display = "";
    var box = document.createElement("div"); box.className = "ls-feature";
    var l = document.createElement("span"); l.className = "ls-feature-label"; l.textContent = el.getAttribute("data-label") || "Flavor of the week";
    var n = document.createElement("span"); n.className = "ls-feature-name"; n.textContent = f.name;
    box.appendChild(l); box.appendChild(n);
    if (f.note) { var t = document.createElement("span"); t.className = "ls-feature-note"; t.textContent = f.note; box.appendChild(t); }
    el.replaceChildren(box);
  }
  function apply(data) {
    var stock = {};
    data.groups.forEach(function (g) { g.items.forEach(function (i) { stock[norm(i.name)] = i.available; }); });
    style();
    Array.prototype.forEach.call(document.querySelectorAll("[data-levelstone-menu]"), function (el) { list(el, data); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-levelstone-item]"), function (el) { mark(el, stock); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-levelstone-feature]"), function (el) { feature(el, data.feature || null); });
  }
  function load() {
    fetch(FEED, { credentials: "omit" }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && d.groups) apply(d); }).catch(function () { /* offline: leave the menu as it is */ });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load); else load();
  setInterval(load, 120000);
})();
`;
}
