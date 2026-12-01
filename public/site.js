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

  const nav = document.querySelector(".site-nav");
  if (nav) {
    const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 40);
    onScroll(); window.addEventListener("scroll", onScroll, { passive: true });
  }
})();
