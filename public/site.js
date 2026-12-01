// Shared by every page: light/dark theme, the mobile menu and the nav that
// turns solid once the page scrolls past the photo.
(function () {
  const body = document.body;
  let theme = null;
  try { theme = localStorage.getItem("railmitra-theme"); } catch { /* storage blocked */ }
  if (theme === "dark" || (!theme && matchMedia("(prefers-color-scheme: dark)").matches)) body.classList.add("dark");

  const themeBtn = document.getElementById("themeBtn");
  if (themeBtn) themeBtn.addEventListener("click", () => {
    body.classList.toggle("dark");
    try { localStorage.setItem("railmitra-theme", body.classList.contains("dark") ? "dark" : "light"); } catch { /* ignore */ }
  });

  const menuBtn = document.getElementById("menuBtn"), links = document.getElementById("navLinks");
  if (menuBtn && links) {
    menuBtn.addEventListener("click", () => {
      const open = links.classList.toggle("open");
      menuBtn.setAttribute("aria-expanded", open);
    });
    links.addEventListener("click", (e) => { if (e.target.closest("a")) { links.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); } });
  }

  // "Plan a trip" on the home page jumps back to the search and focuses it.
  document.addEventListener("click", (e) => {
    const plan = e.target.closest("[data-plan]"), from = document.getElementById("from");
    if (!plan || !from) return;
    e.preventDefault();
    const journeyTab = document.querySelector('[data-mode="journey"]');
    if (journeyTab && !journeyTab.classList.contains("active")) journeyTab.click();
    window.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(() => from.focus({ preventScroll: true }), 350);
  });

  const nav = document.querySelector(".site-nav");
  if (nav) {
    const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 40);
    onScroll(); window.addEventListener("scroll", onScroll, { passive: true });
  }
})();
