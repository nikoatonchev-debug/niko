/* Bestellschluss-Hinweis (Startseite und Shop): Das Datum kommt aus dem
 * Admin-Bereich (Einstellungen). Ist keins eingestellt, wird der Hinweis
 * ausgeblendet. Nach dem Bestellschluss steht dort, dass gerade nicht
 * bestellt werden kann. */
(function () {
  const TZ = "Europe/Berlin";
  function deadlineText(d) {
    const day = d.toLocaleDateString("de-DE", { timeZone: TZ, day: "numeric", month: "long" });
    const time = d.toLocaleTimeString("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
    return time === "23:59" ? day : `${day}, ${time} Uhr`;
  }
  async function update() {
    const boxes = document.querySelectorAll(".deadline-box");
    if (!boxes.length || typeof SFDB === "undefined") return;
    const st = await SFDB.getShopSettings(true);
    if (st.unavailable) return; // Datenbank nicht erreichbar: festen Text stehen lassen
    await SF.timeReady;
    const d = st.orderDeadline;
    boxes.forEach((box) => {
      const text = box.querySelector(".deadline-text");
      if (!d) {
        box.hidden = true;
        return;
      }
      box.hidden = false;
      const closed = SF.now() > d;
      box.classList.toggle("deadline-closed", closed);
      if (box.hasAttribute("data-strip")) {
        text.innerHTML = closed
          ? `<strong>Bestellschluss war am ${SF.escapeHtml(deadlineText(d))}</strong>`
          : `<strong>Bestellen bis ${SF.escapeHtml(deadlineText(d))}</strong>`;
        return;
      }
      text.innerHTML = closed
        ? `<strong>Bestellschluss war am ${SF.escapeHtml(deadlineText(d))}.</strong> Gerade kann man nicht mehr bestellen.`
        : `<strong>Bestellen bis ${SF.escapeHtml(deadlineText(d))}.</strong> Gedruckt wird erst danach.`;
    });
  }
  document.addEventListener("DOMContentLoaded", () => {
    update();
    setInterval(update, 60000);
  });
})();
