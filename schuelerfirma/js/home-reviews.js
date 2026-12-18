/* Startseite: die 3 neuesten guten Bewertungen zeigen (nur lesen). */
(function () {
  const stars = (n) => "★★★★★".slice(0, n) + "☆☆☆☆☆".slice(0, 5 - n);
  document.addEventListener("DOMContentLoaded", async () => {
    const box = document.getElementById("home-reviews");
    if (!box || typeof SFDB === "undefined") return;
    try {
      const list = (await SFDB.getReviews()).filter((r) => Number(r.rating) >= 4 && r.comment).slice(0, 3);
      if (!list.length) return;
      document.getElementById("home-reviews-list").innerHTML = list
        .map((r) => `<blockquote class="quote-card">
          <div class="quote-stars" aria-label="${Number(r.rating)} von 5 Sternen">${stars(Math.max(0, Math.min(5, Number(r.rating) || 0)))}</div>
          <p>„${SF.escapeHtml(String(r.comment).slice(0, 220))}${String(r.comment).length > 220 ? " …" : ""}“</p>
          <footer>– ${SF.escapeHtml(r.name || "Kund:in")}</footer>
        </blockquote>`)
        .join("");
      box.classList.remove("hidden");
    } catch (e) {
      /* ohne Bewertungen einfach weglassen */
    }
  });
})();
