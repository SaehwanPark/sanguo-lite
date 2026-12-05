(() => {
  const sections = [...document.querySelectorAll(".guide-section")];
  const tocLinks = [...document.querySelectorAll(".toc-link")];
  const searchInput = document.getElementById("guide-search");
  const clearBtn = document.getElementById("guide-search-clear");
  const searchStatus = document.getElementById("guide-search-status");
  const emptyNotice = document.getElementById("guide-empty");
  const resetBtn = document.getElementById("guide-reset-search");
  const sidebar = document.getElementById("guide-sidebar");
  const navToggle = document.getElementById("nav-toggle");

  function setActiveLink(id) {
    for (const link of tocLinks) {
      const match = link.getAttribute("href") === `#${id}`;
      link.classList.toggle("active", match);
      if (match) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }

  if ("IntersectionObserver" in window && sections.length > 0) {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveLink(visible[0].target.id);
        }
      },
      { rootMargin: "-90px 0px -65% 0px", threshold: 0 }
    );
    for (const section of sections) observer.observe(section);
  }

  function applyFilter(raw) {
    const query = raw.trim().toLowerCase();
    clearBtn.hidden = query === "";
    let visibleCount = 0;

    for (const section of sections) {
      const text = section.textContent.toLowerCase();
      const keywords = (section.dataset.keywords ?? "").toLowerCase();
      const matches = query === "" || text.includes(query) || keywords.includes(query);
      section.hidden = !matches;
      const link = tocLinks.find((item) => item.getAttribute("href") === `#${section.id}`);
      if (link) link.parentElement.hidden = !matches;
      if (matches) visibleCount += 1;
    }

    emptyNotice.hidden = visibleCount > 0;
    searchStatus.textContent =
      query === "" ? "전체 9장 표시 중" : `검색 결과: ${visibleCount} / ${sections.length}장`;
  }

  searchInput?.addEventListener("input", (event) => {
    applyFilter(event.target.value);
  });

  function resetSearch() {
    if (!searchInput) return;
    searchInput.value = "";
    applyFilter("");
    searchInput.focus();
  }

  clearBtn?.addEventListener("click", resetSearch);
  resetBtn?.addEventListener("click", resetSearch);

  navToggle?.addEventListener("click", () => {
    const expanded = navToggle.getAttribute("aria-expanded") === "true";
    navToggle.setAttribute("aria-expanded", String(!expanded));
    sidebar?.classList.toggle("open", !expanded);
  });

  for (const link of tocLinks) {
    link.addEventListener("click", () => {
      if (window.innerWidth <= 960 && sidebar?.classList.contains("open")) {
        sidebar.classList.remove("open");
        navToggle?.setAttribute("aria-expanded", "false");
      }
    });
  }
})();
