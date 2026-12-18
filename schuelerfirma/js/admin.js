(function () {
  const IDLE_LIMIT_MS = 30 * 60 * 1000;
  const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
  const MAX_IMAGES = 40; // jedes Foto ist ein eigenes Datenbank-Dokument (höchstens ca. 150 KB)
  const esc = (s) => SF.escapeHtml(s);

  let lastActivity = Date.now();
  let products = [];
  let editingProductId = null;
  // Fotos in Farb-Gruppen: Alle Fotos einer Gruppe haben dieselbe Farbe
  // (z. B. vorne und hinten vom blauen Pulli). Ein Foto auf ein anderes ziehen = zusammen in eine Gruppe.
  let colorGroups = []; // [{ name, hex, hexTouched, photos: [{ id, src, imageId }] }]
  let photoSeq = 0;
  let photosLoading = false; // beim Bearbeiten: gespeicherte Fotos werden noch geladen
  let editToken = 0;

  // Farbnamen-Vorschläge mit passendem Farbkreis (man kann auch eigene Namen eintragen)
  const COLOR_PRESETS = [
    ["Schwarz", "#1b1b1b"], ["Weiß", "#ffffff"], ["Grau", "#8c8c8c"], ["Hellgrau", "#c9c9c9"],
    ["Dunkelgrau", "#4a4a4a"], ["Blau", "#1f5fbf"], ["Hellblau", "#86bce8"], ["Dunkelblau", "#1c2a4d"],
    ["Navy", "#1f2a44"], ["Türkis", "#1fa5a5"], ["Grün", "#2e7d32"], ["Hellgrün", "#8bc34a"],
    ["Dunkelgrün", "#1e4d2b"], ["Mint", "#a8e6cf"], ["Oliv", "#6b6b2e"], ["Gelb", "#f4d03f"],
    ["Orange", "#ef7d22"], ["Rot", "#c62828"], ["Bordeaux", "#6d1a2b"], ["Rosa", "#f4b6c8"],
    ["Pink", "#e84f8a"], ["Lila", "#7b4ea8"], ["Braun", "#6d4c35"], ["Beige", "#d9c7a3"],
    ["Creme", "#f3ead6"], ["Sand", "#cbb68e"],
  ];
  function presetHex(name) {
    const key = SF.colorKey(name).replace("weiss", "weiß");
    const hit = COLOR_PRESETS.find(([n]) => SF.colorKey(n) === key);
    return hit ? hit[1] : null;
  }

  // ---------- Anmeldung / Ansicht ----------
  function showOnly(id) {
    ["admin-login", "admin-dashboard"].forEach((s) =>
      document.getElementById(s).classList.toggle("hidden", s !== id)
    );
  }
  function showLogin(notice, type) {
    showOnly("admin-login");
    if (notice) SFUI.showMessage(document.getElementById("login-message"), notice, type || "error");
  }
  async function showDashboard() {
    const user = SFDB.currentUser();
    document.getElementById("admin-email-label").textContent = user ? user.email : "";
    showOnly("admin-dashboard");
    await renderAll();
  }

  async function handleAuthState(user) {
    if (!user) {
      showOnly("admin-login");
      return;
    }
    if (!user.isAdmin) {
      await SFDB.logout();
      showLogin(
        user.emailVerified
          ? "Dieses Konto hat keinen Zugriff auf den Admin-Bereich."
          : "Bitte bestätige zuerst deine E-Mail-Adresse (Link in der E-Mail) und melde dich dann erneut an.",
        "error"
      );
      return;
    }
    lastActivity = Date.now();
    await showDashboard();
  }

  function watchIdle() {
    ["click", "keydown"].forEach((ev) =>
      document.addEventListener(ev, () => (lastActivity = Date.now()), { passive: true })
    );
    setInterval(async () => {
      if (!document.getElementById("admin-dashboard").classList.contains("hidden") && Date.now() - lastActivity > IDLE_LIMIT_MS) {
        await SFDB.logout();
        showLogin("Du wurdest nach 30 Minuten ohne Aktivität automatisch abgemeldet.", "error");
      }
    }, 60 * 1000);
  }

  function setupLogin() {
    const form = document.getElementById("login-form");
    const msg = document.getElementById("login-message");
    const btn = document.getElementById("login-submit");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = SF.clampText(document.getElementById("login-email").value, 100);
      const pw = document.getElementById("login-password").value;
      if (!email || !pw) {
        SFUI.showMessage(msg, "Bitte gib E-Mail-Adresse und Passwort ein.", "error");
        return;
      }
      btn.disabled = true;
      btn.textContent = "Einen Moment …";
      try {
        await SFDB.login(email, pw);
        form.reset();
        SFUI.hideMessage(msg);
        // Weiter geht es in handleAuthState (onAuthChange)
        await handleAuthState(SFDB.currentUser());
      } catch (err) {
        SFUI.showMessage(msg, SFDB.errorMessage(err), "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Anmelden";
      }
    });

    document.getElementById("admin-reset-link").addEventListener("click", async (e) => {
      e.preventDefault();
      const email = SF.clampText(document.getElementById("login-email").value, 100);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        SFUI.showMessage(msg, "Bitte gib oben deine E-Mail-Adresse ein und tippe dann noch einmal auf „Passwort vergessen?“.", "error");
        return;
      }
      try {
        await SFDB.resetPassword(email);
        SFUI.showMessage(msg, "Falls es ein Konto mit dieser E-Mail-Adresse gibt, haben wir dir einen Link geschickt (auch im Spam-Ordner nachsehen).", "success");
      } catch (err) {
        SFUI.showMessage(msg, SFDB.errorMessage(err), "error");
      }
    });
  }

  // ---------- Tabs ----------
  function setupTabs() {
    const buttons = Array.from(document.querySelectorAll(".admin-tab-btn"));
    document.querySelector(".admin-tabs").setAttribute("role", "tablist");
    function activate(btn) {
      buttons.forEach((b) => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
        b.setAttribute("tabindex", on ? "0" : "-1");
        document.getElementById("panel-" + b.dataset.tab).classList.toggle("active", on);
      });
    }
    buttons.forEach((btn, i) => {
      btn.setAttribute("role", "tab");
      btn.id = "tab-" + btn.dataset.tab;
      btn.setAttribute("aria-controls", "panel-" + btn.dataset.tab);
      const panel = document.getElementById("panel-" + btn.dataset.tab);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", btn.id);
      btn.addEventListener("click", () => activate(btn));
      btn.addEventListener("keydown", (e) => {
        let next = null;
        if (e.key === "ArrowRight") next = buttons[(i + 1) % buttons.length];
        if (e.key === "ArrowLeft") next = buttons[(i - 1 + buttons.length) % buttons.length];
        if (e.key === "Home") next = buttons[0];
        if (e.key === "End") next = buttons[buttons.length - 1];
        if (next) {
          e.preventDefault();
          activate(next);
          next.focus();
        }
      });
    });
    activate(buttons.find((b) => b.classList.contains("active")) || buttons[0]);
  }

  function loadError(tbodyId, cols, err) {
    document.getElementById(tbodyId).innerHTML = `<tr><td colspan="${cols}" class="table-empty">${esc(SFDB.errorMessage(err))}</td></tr>`;
  }

  async function guarded(fn) {
    try {
      await fn();
    } catch (err) {
      alert(SFDB.errorMessage(err));
    }
  }

  // ---------- Produkte ----------
  async function renderProducts() {
    const el = document.getElementById("product-table-body");
    try {
      products = await SFDB.getProducts();
    } catch (err) {
      loadError("product-table-body", 8, err);
      return;
    }
    if (products.length === 0) {
      el.innerHTML = `<tr><td colspan="8" class="table-empty">Noch keine Produkte angelegt.</td></tr>`;
      return;
    }
    el.innerHTML = products
      .map((p) => {
        const id = esc(p.id);
        const remaining = SF.getProductRemaining(p);
        const soldOut = remaining !== null && remaining <= 0;
        const soldInfo = `<br><span class="hint">${Number(p.sold) || 0} verkauft</span>`;
        const stockBadge =
          (remaining === null
            ? "unbegrenzt"
            : soldOut
            ? `<span class="badge badge-declined">ausverkauft</span>`
            : `${remaining} übrig`) + soldInfo;
        const thumb = SF.photoCount(p)
          ? `<img alt="" class="admin-thumb" data-thumb="${id}">`
          : `<span class="admin-thumb" style="background:${SF.safeColor(p.color, "#999999")};"></span>`;
        const colors = SF.productColors(p);
        const colorDots = colors.length
          ? `<div class="swatch-mini-row">${colors
              .map(
                (c) =>
                  `<span class="swatch-dot swatch-dot-sm" style="background:${SF.safeColor(c.hex)}" title="${esc(c.name)}" aria-hidden="true"></span>`
              )
              .join("")}<span class="sr-only">Farben: ${esc(colors.map((c) => c.name).join(", "))}</span></div>`
          : SF.photoCount(p)
          ? `<br><span class="hint">Fotos ohne Farbe – bitte bearbeiten</span>`
          : "";
        return `
      <tr>
        <td>${thumb}</td>
        <td>${esc(p.name)}</td>
        <td>${esc(p.description || "")}</td>
        <td>${SF.formatPrice(p.price)}</td>
        <td>${esc((p.sizes || []).join(", "))}${colorDots}</td>
        <td>${stockBadge}</td>
        <td><span class="badge ${p.active ? "badge-accepted" : ""}">${p.active ? "aktiv" : "inaktiv"}</span></td>
        <td class="actions-cell">
          <button class="btn btn-outline btn-small" data-edit-product="${id}" aria-label="${esc(p.name)} bearbeiten">Bearbeiten</button>
          <button class="btn btn-outline btn-small" data-toggle="${id}" aria-label="${esc(p.name)} ${p.active ? "deaktivieren" : "aktivieren"}">${p.active ? "Deaktivieren" : "Aktivieren"}</button>
          <button class="btn btn-danger btn-small" data-delete-product="${id}" aria-label="${esc(p.name)} löschen">Löschen</button>
        </td>
      </tr>`;
      })
      .join("");

    el.querySelectorAll("[data-toggle]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          const p = products.find((x) => x.id === btn.getAttribute("data-toggle"));
          if (!p) return;
          if (!confirm(p.active ? `„${p.name}“ wirklich DEAKTIVIEREN? Dann ist es im Shop nicht mehr zu sehen.` : `„${p.name}“ wirklich AKTIVIEREN? Dann ist es im Shop zu sehen.`)) return;
          await SFDB.setProductActive(p.id, !p.active);
          await renderProducts();
          renderStats();
        })
      )
    );
    el.querySelectorAll("[data-delete-product]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          const id = btn.getAttribute("data-delete-product");
          if (!confirm("Dieses Produkt wirklich LÖSCHEN?\n\nDas kann man nicht rückgängig machen. (Bestellungen und Rechnungen bleiben erhalten.)")) return;
          await SFDB.deleteProduct(id);
          if (editingProductId === id) exitEditMode();
          await renderProducts();
          renderStats();
        })
      )
    );
    el.querySelectorAll("[data-edit-product]").forEach((btn) =>
      btn.addEventListener("click", () => enterEditMode(btn.getAttribute("data-edit-product")))
    );
    // Vorschaubilder nachladen (jedes Foto ist ein eigenes Dokument)
    products.forEach((p) => {
      const img = el.querySelector(`[data-thumb="${CSS.escape(p.id)}"]`);
      if (img) SFDB.getProductImage(p, 0).then((src) => src && (img.src = src)).catch(() => {});
    });
  }

  const allPhotos = () => colorGroups.flatMap((g) => g.photos);
  function newPhoto(src, imageId) {
    return { id: ++photoSeq, src, imageId: imageId || null };
  }
  function newGroup(photos, name, hex) {
    return { name: name || "", hex: SF.safeColor(hex, "#9e9e9e"), hexTouched: !!name, photos };
  }
  function groupTitle(g, gi) {
    return SF.colorKey(g.name) ? g.name.trim() : `Gruppe ${gi + 1} (noch ohne Farbe)`;
  }
  function groupOfPhoto(id) {
    return colorGroups.findIndex((g) => g.photos.some((ph) => ph.id === id));
  }

  // Foto in eine andere Gruppe schieben (target = Gruppen-Nummer oder "new" für eine eigene Farbe)
  function movePhoto(id, target) {
    const from = groupOfPhoto(id);
    if (from < 0 || target === from) return false;
    const src = colorGroups[from];
    if (target === "new" && src.photos.length === 1) return false;
    const photo = src.photos.splice(src.photos.findIndex((ph) => ph.id === id), 1)[0];
    if (target === "new") {
      colorGroups.splice(from + 1, 0, newGroup([photo]));
    } else {
      const dest = colorGroups[target];
      // Letztes Foto einer Gruppe mit Farbe wandert in eine Gruppe ohne Farbe -> Farbe mitnehmen
      if (!src.photos.length && !SF.colorKey(dest.name) && SF.colorKey(src.name)) {
        Object.assign(dest, { name: src.name, hex: src.hex, hexTouched: src.hexTouched });
      }
      dest.photos.push(photo);
    }
    colorGroups = colorGroups.filter((g) => g.photos.length);
    return true;
  }

  function moveOptionsHtml(gi) {
    const options = colorGroups
      .map((g, xi) => (xi === gi ? "" : `<option value="${xi}">zu ${esc(groupTitle(g, xi))}</option>`))
      .join("");
    const own = colorGroups[gi].photos.length > 1 ? `<option value="new">eigene neue Farbe</option>` : "";
    return options + own;
  }

  // Farb-Gruppen mit ihren Fotos. Die Eingaben werden über
  // setupImageColorFields() (einmal, per Event-Delegation) ausgewertet.
  function renderImagePreview() {
    const el = document.getElementById("pf-image-preview");
    let n = 0;
    el.innerHTML =
      colorGroups
        .map((g, gi) => {
          const numbers = [];
          const moves = moveOptionsHtml(gi);
          const photos = g.photos
            .map((ph) => {
              n++;
              numbers.push(n);
              return `<div class="group-photo" data-photo="${ph.id}">
              <img src="${esc(ph.src)}" alt="Foto ${n}" draggable="false">
              <button type="button" class="photo-remove" data-remove-photo="${ph.id}" aria-label="Foto ${n} entfernen">&times;</button>
              ${
                moves
                  ? `<label class="sr-only" for="pf-photo-move-${ph.id}">Foto ${n} verschieben</label>
              <select id="pf-photo-move-${ph.id}" class="photo-move" data-photo-move="${ph.id}">
                <option value="" selected>Verschieben …</option>${moves}
              </select>`
                  : ""
              }
            </div>`;
            })
            .join("");
          const which = numbers.length > 1 ? `Fotos ${numbers.slice(0, -1).join(", ")} und ${numbers[numbers.length - 1]}` : `Foto ${numbers[0]}`;
          return `<div class="color-group" data-group="${gi}">
            <div class="color-group-photos">${photos}</div>
            <label for="pf-grp-name-${gi}" class="img-color-label">${
              numbers.length > 1 ? `Farbe für diese ${numbers.length} Fotos` : "Farbe"
            }<span class="sr-only"> (${which})</span></label>
            <div class="img-color">
              <input type="color" id="pf-grp-hex-${gi}" data-grp-hex="${gi}" value="${SF.safeColor(g.hex, "#9e9e9e")}" aria-label="Farbkreis für ${which}">
              <input type="text" id="pf-grp-name-${gi}" data-grp-name="${gi}" list="pf-color-names" maxlength="20"
                placeholder="z. B. Blau" autocomplete="off" value="${esc(g.name)}">
            </div>
          </div>`;
        })
        .join("") + (colorGroups.length > 1 || allPhotos().length > 1 ? `<div class="color-group color-group-new" data-group="new" aria-hidden="true">Hier ablegen = eigene Farbe</div>` : "");
    // Die einzelne Farbe wird nur noch gebraucht, wenn es gar kein Foto gibt
    document.getElementById("pf-color-field").classList.toggle("hidden", colorGroups.length > 0);
    document.getElementById("pf-images-hint").classList.toggle("hidden", colorGroups.length === 0);
  }

  function announcePhotos(text) {
    const live = document.getElementById("pf-photo-live");
    live.textContent = "";
    setTimeout(() => (live.textContent = text), 50);
  }

  function setupImageColorFields() {
    const el = document.getElementById("pf-image-preview");
    const msg = document.getElementById("product-message");

    el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-photo]");
      if (!btn) return;
      const id = Number(btn.getAttribute("data-remove-photo"));
      const gi = groupOfPhoto(id);
      colorGroups[gi].photos = colorGroups[gi].photos.filter((ph) => ph.id !== id);
      colorGroups = colorGroups.filter((g) => g.photos.length);
      renderImagePreview();
      document.getElementById("pf-images").focus();
    });

    // Ohne Ziehen (Tastatur, Handy): "Verschieben …"-Auswahl unter jedem Foto
    el.addEventListener("change", (e) => {
      const sel = e.target.closest("[data-photo-move]");
      if (!sel || !sel.value) return;
      const id = Number(sel.getAttribute("data-photo-move"));
      if (!movePhoto(id, sel.value === "new" ? "new" : Number(sel.value))) return;
      renderImagePreview();
      const gi = groupOfPhoto(id);
      announcePhotos(`Foto verschoben. Es gehört jetzt zu: ${groupTitle(colorGroups[gi], gi)}.`);
      const again = document.getElementById(`pf-photo-move-${id}`);
      (again || document.getElementById(`pf-grp-name-${gi}`)).focus();
    });

    el.addEventListener("input", (e) => {
      const t = e.target;
      if (t.hasAttribute("data-grp-name")) {
        const gi = Number(t.getAttribute("data-grp-name"));
        const g = colorGroups[gi];
        g.name = t.value;
        t.removeAttribute("aria-invalid");
        el.querySelectorAll(`[data-photo-move] option[value="${gi}"]`).forEach((o) => (o.textContent = "zu " + groupTitle(g, gi)));
        // Hinweis "Farbe fehlt" weg, sobald jede Gruppe eine Farbe hat
        if (msg.dataset.kind === "color" && colorGroups.every((x) => SF.colorKey(x.name))) {
          SFUI.hideMessage(msg);
          delete msg.dataset.kind;
        }
        // Gleicher Name wie bei einer anderen Gruppe -> gleicher Kreis; sonst Vorschlag aus der Liste
        const same = colorGroups.find((x, j) => j !== gi && SF.colorKey(x.name) && SF.colorKey(x.name) === SF.colorKey(g.name));
        const hex = same ? same.hex : !g.hexTouched ? presetHex(g.name) : null;
        if (hex) {
          g.hex = hex;
          document.getElementById(`pf-grp-hex-${gi}`).value = hex;
        }
      } else if (t.hasAttribute("data-grp-hex")) {
        const gi = Number(t.getAttribute("data-grp-hex"));
        const g = colorGroups[gi];
        g.hex = SF.safeColor(t.value, "#9e9e9e");
        g.hexTouched = true;
        // Gruppen mit demselben Farbnamen bekommen denselben Kreis
        colorGroups.forEach((x, j) => {
          if (j !== gi && SF.colorKey(x.name) && SF.colorKey(x.name) === SF.colorKey(g.name)) {
            x.hex = g.hex;
            x.hexTouched = true;
            document.getElementById(`pf-grp-hex-${j}`).value = g.hex;
          }
        });
      }
    });

    // Ziehen und Ablegen mit Maus oder Finger (Pointer Events)
    let drag = null;
    function dropTargetAt(x, y) {
      const under = document.elementFromPoint(x, y);
      return under ? under.closest("#pf-image-preview .color-group") : null;
    }
    function endDrag(apply) {
      if (!drag) return;
      const d = drag;
      drag = null;
      document.removeEventListener("keydown", onDragKey);
      if (d.ghost) d.ghost.remove();
      el.classList.remove("dragging");
      el.querySelectorAll(".drop-target, .is-dragging").forEach((x) => x.classList.remove("drop-target", "is-dragging"));
      if (!apply || !d.active || !d.target) return;
      const t = d.target.getAttribute("data-group");
      if (movePhoto(d.id, t === "new" ? "new" : Number(t))) {
        renderImagePreview();
        const gi = groupOfPhoto(d.id);
        announcePhotos(`Foto verschoben. Es gehört jetzt zu: ${groupTitle(colorGroups[gi], gi)}.`);
      }
    }
    function onDragKey(e) {
      if (e.key === "Escape") endDrag(false);
    }
    el.addEventListener("pointerdown", (e) => {
      const img = e.target.closest(".group-photo img");
      if (!img || e.button > 0) return;
      e.preventDefault();
      const photo = img.closest(".group-photo");
      drag = { id: Number(photo.getAttribute("data-photo")), x: e.clientX, y: e.clientY, pointerId: e.pointerId, photo, img, active: false, target: null, ghost: null };
      try {
        img.setPointerCapture(e.pointerId);
      } catch (err) {
        /* egal */
      }
      document.addEventListener("keydown", onDragKey);
    });
    el.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
        drag.active = true;
        drag.ghost = drag.img.cloneNode();
        drag.ghost.className = "drag-ghost";
        drag.ghost.alt = "";
        document.body.appendChild(drag.ghost);
        drag.photo.classList.add("is-dragging");
        el.classList.add("dragging");
      }
      drag.ghost.style.left = e.clientX + "px";
      drag.ghost.style.top = e.clientY + "px";
      const target = dropTargetAt(e.clientX, e.clientY);
      if (target !== drag.target) {
        if (drag.target) drag.target.classList.remove("drop-target");
        drag.target = target;
        if (target) target.classList.add("drop-target");
      }
      // Am Bildschirmrand mitscrollen
      if (e.clientY < 70) window.scrollBy(0, -12);
      else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 12);
    });
    el.addEventListener("pointerup", (e) => {
      if (drag && e.pointerId === drag.pointerId) endDrag(true);
    });
    el.addEventListener("pointercancel", () => endDrag(false));
  }

  // Fotos und Farben zum Speichern: Fotos einer Gruppe stehen nebeneinander,
  // gleich geschriebene Farben werden vereinheitlicht ("blau" und "Blau" = ein Kreis).
  function photosForSave() {
    const seen = {};
    const photos = [];
    const imageColors = [];
    colorGroups.forEach((g) => {
      let name = SF.clampText(g.name, 20);
      name = name.charAt(0).toUpperCase() + name.slice(1);
      const key = SF.colorKey(name);
      if (!seen[key]) seen[key] = { name, hex: SF.safeColor(g.hex, "#9e9e9e") };
      g.photos.forEach((ph) => {
        photos.push({ src: ph.src, imageId: ph.imageId });
        imageColors.push(seen[key]);
      });
    });
    return { photos, imageColors };
  }

  // Während Fotos geladen/vorbereitet werden: Speichern und weitere Fotos sperren
  function setPhotosBusy(text) {
    const note = document.getElementById("pf-photos-loading");
    note.textContent = text || "";
    note.classList.toggle("hidden", !text);
    document.getElementById("product-form-submit").disabled = !!text;
    document.getElementById("pf-images").disabled = !!text;
  }

  async function enterEditMode(id) {
    const p = products.find((x) => x.id === id);
    if (!p) return;
    const token = ++editToken;
    editingProductId = id;
    document.getElementById("pf-name").value = p.name;
    document.getElementById("pf-description").value = p.description || "";
    document.getElementById("pf-price").value = p.price;
    document.getElementById("pf-color").value = SF.safeColor(p.color);
    document.getElementById("pf-sizes").value = (p.sizes || []).join(", ");
    // Angezeigt wird, wie viele Stück NOCH DA sind (nicht der ursprüngliche Bestand)
    const remaining = SF.getProductRemaining(p);
    document.getElementById("pf-stock").value = remaining === null ? "" : remaining;
    const info = document.getElementById("pf-stock-info");
    info.textContent = `Bisher verkauft: ${Number(p.sold) || 0} Stück. Trag hier ein, wie viele ab jetzt noch zu haben sind.`;
    info.classList.remove("hidden");
    colorGroups = [];
    renderImagePreview();
    document.getElementById("product-form-title").textContent = "Produkt bearbeiten: " + p.name;
    document.getElementById("product-form-submit").textContent = "Änderungen speichern";
    document.getElementById("product-form-cancel").classList.remove("hidden");
    document.getElementById("product-form").scrollIntoView({ behavior: "smooth", block: "start" });
    document.getElementById("pf-name").focus({ preventScroll: true });
    if (!SF.photoCount(p)) return;

    // Gespeicherte Fotos laden. Bis sie da sind, darf nicht gespeichert werden
    // (sonst würden die Fotos verloren gehen).
    photosLoading = true;
    setPhotosBusy(`${SF.photoCount(p)} Fotos werden geladen …`);
    let srcs;
    try {
      srcs = await SFDB.getAllProductImages(p);
    } catch (err) {
      if (token !== editToken) return;
      setPhotosBusy("Die Fotos konnten nicht geladen werden. Bitte die Seite neu laden und nochmal auf „Bearbeiten“ klicken.");
      return;
    }
    if (token !== editToken) return; // inzwischen abgebrochen oder anderes Produkt gewählt
    // Fotos mit derselben Farbe wieder zu einer Gruppe zusammenfassen
    srcs.forEach((src, i) => {
      if (!src) return; // Foto gibt es nicht mehr
      const c = (p.imageColors || [])[i] || {};
      const photo = newPhoto(src, p.imageIds[i]);
      const key = SF.colorKey(c.name);
      const g = key && colorGroups.find((x) => SF.colorKey(x.name) === key);
      if (g) g.photos.push(photo);
      else colorGroups.push(newGroup([photo], c.name, c.hex));
    });
    photosLoading = false;
    setPhotosBusy("");
    renderImagePreview();
  }

  function exitEditMode() {
    editToken++;
    editingProductId = null;
    colorGroups = [];
    photosLoading = false;
    setPhotosBusy("");
    document.getElementById("product-form").reset();
    document.getElementById("pf-color").value = "#2c6e6b";
    renderImagePreview();
    document.getElementById("product-form-title").textContent = "Produkt hinzufügen";
    document.getElementById("product-form-submit").textContent = "Produkt hinzufügen";
    document.getElementById("product-form-cancel").classList.add("hidden");
    document.getElementById("pf-stock-info").classList.add("hidden");
  }

  function setupProductForm() {
    const form = document.getElementById("product-form");
    const msg = document.getElementById("product-message");
    document.getElementById("pf-color").value = "#2c6e6b";
    document.getElementById("pf-color-names").innerHTML = COLOR_PRESETS.map(([n]) => `<option value="${esc(n)}"></option>`).join("");
    setupImageColorFields();

    // Bilder werden neu als JPEG gezeichnet: das entfernt versteckte Daten
    // (z. B. GPS-Standort aus Handyfotos) und alles, was kein Bild ist.
    document.getElementById("pf-images").addEventListener("change", async (e) => {
      const problems = [];
      const chosen = Array.from(e.target.files || []);
      let done = 0;
      for (const file of chosen) {
        if (allPhotos().length >= MAX_IMAGES) {
          problems.push(`Maximal ${MAX_IMAGES} Fotos pro Produkt – die restlichen wurden nicht hinzugefügt.`);
          break;
        }
        if (chosen.length > 1) setPhotosBusy(`Fotos werden vorbereitet … ${++done} von ${chosen.length}`);
        if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
          problems.push(`„${file.name}“ ist kein JPG-, PNG-, WebP- oder GIF-Bild.`);
          continue;
        }
        if (file.size > MAX_IMAGE_BYTES) {
          problems.push(`„${file.name}“ ist größer als 15 MB.`);
          continue;
        }
        try {
          const img = await SF.resizeImageFile(file, 1400, 450 * 1024);
          colorGroups.push(newGroup([newPhoto(img)])); // jedes neue Foto erst mal eigene Gruppe
        } catch (err) {
          problems.push(`„${file.name}“ konnte nicht gelesen werden.`);
        }
      }
      e.target.value = "";
      setPhotosBusy("");
      const firstNew = colorGroups.findIndex((g) => !SF.colorKey(g.name));
      renderImagePreview();
      if (problems.length) SFUI.showMessage(msg, problems.join(" "), "error");
      else SFUI.hideMessage(msg);
      // Gleich zur Farbe der ersten Gruppe ohne Farbe springen
      if (firstNew > -1 && !problems.length) document.getElementById(`pf-grp-name-${firstNew}`).focus();
    });

    document.getElementById("product-form-cancel").addEventListener("click", exitEditMode);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = SF.clampText(document.getElementById("pf-name").value, 60);
      const description = SF.clampText(document.getElementById("pf-description").value, 500);
      const price = Math.round(parseFloat(document.getElementById("pf-price").value) * 100) / 100;
      const color = SF.safeColor(document.getElementById("pf-color").value);
      const stockRaw = document.getElementById("pf-stock").value;
      const available = stockRaw === "" ? null : Math.max(0, parseInt(stockRaw, 10) || 0);
      const sizes = SF.clampText(document.getElementById("pf-sizes").value, 120)
        .split(",")
        .map((s) => s.trim().slice(0, 10))
        .filter(Boolean);

      let error = null;
      if (!name) error = "Bitte einen Namen eingeben.";
      else if (!(price > 0 && price <= 1000)) error = "Bitte einen Preis zwischen 0,01 und 1000 € eingeben.";
      else if (sizes.length === 0) error = "Bitte mindestens eine Größe angeben.";
      delete msg.dataset.kind;
      const missingColor = colorGroups.findIndex((g) => !SF.colorKey(g.name));
      if (!error && missingColor > -1) {
        error = "Bitte bei jedem Foto bzw. jeder Foto-Gruppe eine Farbe eintragen (z. B. Blau) – beim rot markierten Feld fehlt sie noch.";
        const field = document.getElementById(`pf-grp-name-${missingColor}`);
        field.setAttribute("aria-invalid", "true");
        field.focus();
      }
      if (error) {
        SFUI.showMessage(msg, error, "error");
        if (missingColor > -1) msg.dataset.kind = "color";
        return;
      }
      SFUI.hideMessage(msg);

      const submit = document.getElementById("product-form-submit");
      submit.disabled = true;
      submit.textContent = "Wird gespeichert …";
      const payload = {
        name,
        description,
        price,
        color,
        sizes,
        available,
      };
      Object.assign(payload, photosForSave());
      try {
        if (editingProductId) await SFDB.updateProduct(editingProductId, payload);
        else await SFDB.addProduct(Object.assign({ active: true }, payload));
        exitEditMode();
        await renderProducts();
        renderStats();
        SFUI.showMessage(msg, "Gespeichert.", "success");
      } catch (err) {
        SFUI.showMessage(msg, SFDB.errorMessage(err), "error");
      } finally {
        submit.disabled = false;
        submit.textContent = editingProductId ? "Änderungen speichern" : "Produkt hinzufügen";
      }
    });
  }

  // ---------- Bestellungen (Shop) ----------
  let orders = [];
  // ---------- Rechnungen ----------
  // Shop-Rechnungen kommen aus den Bestellungen, dazu selbst erstellte und
  // reservierte Nummern (manualInvoices). Alles in einer Liste, neueste Nummer oben.
  let manualInvoices = [];
  async function renderInvoices() {
    const el = document.getElementById("invoices-table-body");
    const live = SFDB.invoicesLive();
    document.getElementById("invoices-not-live").classList.toggle("hidden", live);
    document.getElementById("invoices-live-cards").classList.toggle("hidden", !live);
    document.getElementById("inv-builder-card").classList.toggle("hidden", !live);
    if (live) {
      try {
        const [next, manual] = await Promise.all([SFDB.getNextInvoiceNumber(), SFDB.getManualInvoices()]);
        manualInvoices = manual;
        document.getElementById("inv-next").textContent = next;
        document.getElementById("inv-next-input").value = next;
        document.getElementById("ib-submit").textContent = `Rechnung erstellen (bekommt Nr. ${next})`;
      } catch (err) {
        SFUI.showMessage(document.getElementById("invoices-notice"), SFDB.errorMessage(err), "error");
      }
    }
    const rows = orders
      .map((o) => ({ kind: o.invoiceByEmail ? "shop-mail" : "shop", number: SFInvoice.number(o), sort: o.invoiceNo, date: o.date,
        who: o.customerName + (o.klasse ? " (" + o.klasse + ")" : ""), total: o.total, link: `rechnung.html?id=${encodeURIComponent(o.id)}&admin=1` }))
      .concat(
        manualInvoices.map((m) => ({ kind: m.kind === "manuell" ? "manuell" : "reserviert", number: String(m.number), sort: m.number, date: m.date || m.createdAt,
          who: m.kind === "manuell" ? m.customerName : m.note || "–", total: m.kind === "manuell" ? SFInvoice.fromManual(m).total : null,
          link: m.kind === "manuell" ? `rechnung.html?manuell=${encodeURIComponent(m.id)}` : null, id: m.id }))
      )
      .sort((a, b) => (Number(b.sort) || 0) - (Number(a.sort) || 0) || String(b.date || "").localeCompare(String(a.date || "")));
    if (rows.length === 0) {
      el.innerHTML = `<tr><td colspan="6" class="table-empty">Noch keine Rechnungen.</td></tr>`;
      return;
    }
    const KIND = {
      "shop-mail": `<span class="badge badge-accepted">Shop · per E-Mail</span>`,
      shop: `<span class="badge">Shop · nur Website</span>`,
      manuell: `<span class="badge badge-ready">Selbst erstellt</span>`,
      reserviert: `<span class="badge badge-open">Nummer genommen</span>`,
    };
    el.innerHTML = rows
      .map((r) => {
        const nr = esc(r.number);
        return `
        <tr>
          <td><strong>${nr}</strong></td>
          <td>${SF.formatDate(r.date, true)}</td>
          <td>${esc(r.who)}</td>
          <td>${r.total === null ? "–" : SF.formatPrice(r.total)}</td>
          <td>${KIND[r.kind]}</td>
          <td class="actions-cell">
            ${r.link ? `<a class="btn btn-outline btn-small" href="${r.link}" aria-label="Rechnung ${nr} ansehen">Ansehen</a>
            <a class="btn btn-outline btn-small" href="${r.link}&drucken=1" aria-label="Rechnung ${nr} als PDF speichern">Als PDF speichern</a>` : ""}
            ${r.id ? `<button type="button" class="btn btn-danger btn-small" data-delete-manual="${esc(r.id)}" aria-label="Eintrag ${nr} löschen">Löschen</button>` : ""}
          </td>
        </tr>`;
      })
      .join("");
    el.querySelectorAll("[data-delete-manual]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          if (!confirm("Diesen Eintrag wirklich LÖSCHEN?\n\nDas kann man nicht rückgängig machen. Die Nummer wird trotzdem nicht noch einmal vergeben.")) return;
          await SFDB.deleteManualInvoice(btn.getAttribute("data-delete-manual"));
          await renderInvoices();
        })
      )
    );
  }

  // Rechnungs-Assistent: Formular -> Live-Vorschau -> speichern mit nächster Nummer
  function builderRowHtml(i, item) {
    item = item || {};
    return `<div class="ib-row" data-row="${i}">
      <div class="ib-name"><label for="ib-n-${i}">Bezeichnung</label><input type="text" id="ib-n-${i}" data-f="name" maxlength="120" value="${esc(item.name || "")}"></div>
      <div class="ib-details"><label for="ib-d-${i}">Details <span class="hint">(z. B. Größe, Farbe)</span></label><input type="text" id="ib-d-${i}" data-f="details" maxlength="120" value="${esc(item.details || "")}"></div>
      <div><label for="ib-q-${i}">Menge</label><input type="text" inputmode="decimal" id="ib-q-${i}" data-f="qty" maxlength="8" value="${esc(item.qty === undefined ? "1" : String(item.qty))}"></div>
      <div><label for="ib-u-${i}">Einheit</label><input type="text" id="ib-u-${i}" data-f="unit" maxlength="20" value="${esc(item.unit || "Stück")}"></div>
      <div><label for="ib-p-${i}">Preis (€)</label><input type="text" inputmode="decimal" id="ib-p-${i}" data-f="price" maxlength="10" placeholder="0,00" value="${esc(item.price === undefined ? "" : String(item.price))}"></div>
      <button type="button" class="ib-remove" data-remove-row="${i}" aria-label="Posten ${i + 1} entfernen">&times;</button>
    </div>`;
  }
  let builderItems = [{}];
  function readBuilderItems() {
    const out = [];
    document.querySelectorAll("#ib-rows .ib-row").forEach((row) => {
      const v = (f) => row.querySelector(`[data-f="${f}"]`).value;
      out.push({
        name: SF.clampText(v("name"), 120),
        details: SF.clampText(v("details"), 120),
        qty: Math.max(0, parseFloat(String(v("qty")).replace(",", ".")) || 0),
        unit: SF.clampText(v("unit"), 20) || "Stück",
        price: Math.max(0, Math.round((parseFloat(String(v("price")).replace(",", ".")) || 0) * 100) / 100),
      });
    });
    return out;
  }
  function renderBuilderRows() {
    document.getElementById("ib-rows").innerHTML = builderItems.map((it, i) => builderRowHtml(i, it)).join("");
  }
  function builderData() {
    const v = (id) => document.getElementById(id).value;
    return {
      kind: "manuell",
      customerName: SF.clampText(v("ib-name"), 80),
      date: v("ib-date") || SF.berlinDateISO(),
      address: SF.clampText(v("ib-address"), 200),
      phone: SF.clampText(v("ib-phone"), 30),
      klasse: SF.clampText(v("ib-klasse"), 20),
      items: readBuilderItems().filter((i) => i.name),
      pay: SF.clampText(v("ib-pay"), 120),
      note: SF.clampText(v("ib-note"), 400),
    };
  }
  function updatePreview() {
    const data = builderData();
    const r = SFInvoice.fromManual(Object.assign({}, data, { number: document.getElementById("inv-next").textContent + " (Vorschau)" }));
    if (!r.items.length) r.items = [{ name: "…", details: "", qty: 0, unit: "", price: 0 }];
    document.getElementById("ib-preview").innerHTML = SFInvoice.render(r);
  }
  function resetBuilder() {
    document.getElementById("inv-builder").reset();
    document.getElementById("ib-date").value = SF.berlinDateISO();
    document.getElementById("ib-pay").value = "bar bei der Abholung";
    builderItems = [{}];
    renderBuilderRows();
    updatePreview();
  }
  // Von einer Spezialbestellung aus: Assistent vorausfüllen
  function fillBuilderFromSpecial(s) {
    resetBuilder();
    document.getElementById("ib-name").value = s.name || "";
    document.getElementById("ib-phone").value = s.phone || "";
    document.getElementById("ib-klasse").value = s.klasse || "";
    builderItems = [{ name: "Spezialbestellung", details: `${String(s.wunsch || "").slice(0, 90)} (Größe ${s.groesse || ""})`, qty: Number(s.menge) || 1, unit: "Stück", price: "" }];
    renderBuilderRows();
    updatePreview();
    document.getElementById("tab-invoices").click();
    document.getElementById("inv-builder-card").scrollIntoView({ behavior: "smooth", block: "start" });
    document.getElementById("ib-p-0").focus({ preventScroll: true });
  }

  function setupInvoiceTools() {
    const notice = document.getElementById("invoices-notice");
    document.getElementById("inv-take-btn").addEventListener("click", () =>
      guarded(async () => {
        SFUI.hideMessage(notice);
        const note = SF.clampText(document.getElementById("inv-take-note").value, 120);
        const next = document.getElementById("inv-next").textContent;
        if (!confirm(`Wirklich die Nummer ${next} nehmen? Sie wird danach nicht mehr vergeben.`)) return;
        const { number } = await SFDB.takeInvoiceNumber({ kind: "reserviert", note, date: SF.berlinDateISO() });
        document.getElementById("inv-take-note").value = "";
        await renderInvoices();
        SFUI.showMessage(notice, `Die Nummer ${number} gehört jetzt dir – sie wird nicht mehr vergeben.`, "success");
      })
    );
    document.getElementById("inv-next-save").addEventListener("click", () =>
      guarded(async () => {
        SFUI.hideMessage(notice);
        const n = parseInt(document.getElementById("inv-next-input").value, 10);
        if (!(n >= 1 && n <= 999999)) {
          SFUI.showMessage(notice, "Bitte eine Zahl ab 1 eintragen.", "error");
          return;
        }
        const current = Number(document.getElementById("inv-next").textContent) || 1;
        if (n < current && !confirm(`Die nächste Nummer ist gerade ${current}. Wirklich auf ${n} zurücksetzen? Dann kann es doppelte Nummern geben.`)) return;
        await SFDB.setNextInvoiceNumber(n);
        await renderInvoices();
        SFUI.showMessage(notice, `Die nächste Rechnung bekommt jetzt die Nummer ${n}.`, "success");
      })
    );

    const form = document.getElementById("inv-builder");
    const msg = document.getElementById("ib-message");
    form.addEventListener("input", () => {
      builderItems = readBuilderItems();
      updatePreview();
    });
    document.getElementById("ib-add-row").addEventListener("click", () => {
      builderItems = readBuilderItems().concat([{}]);
      renderBuilderRows();
      updatePreview();
      document.getElementById(`ib-n-${builderItems.length - 1}`).focus();
    });
    document.getElementById("ib-rows").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-row]");
      if (!btn) return;
      builderItems = readBuilderItems();
      builderItems.splice(Number(btn.getAttribute("data-remove-row")), 1);
      if (!builderItems.length) builderItems = [{}];
      renderBuilderRows();
      updatePreview();
    });
    document.getElementById("ib-reset").addEventListener("click", () => {
      resetBuilder();
      SFUI.hideMessage(msg);
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      guarded(async () => {
        const data = builderData();
        let error = null;
        if (!data.customerName) error = "Bitte den Namen der Kundin / des Kunden eintragen.";
        else if (!data.items.length) error = "Bitte mindestens einen Posten mit Bezeichnung eintragen.";
        else if (data.items.some((i) => !(i.qty > 0))) error = "Bitte bei jedem Posten eine Menge über 0 eintragen.";
        else if (data.items.length > 30) error = "Höchstens 30 Posten pro Rechnung.";
        if (error) {
          SFUI.showMessage(msg, error, "error");
          return;
        }
        if (!confirm(`Rechnung für ${data.customerName} jetzt wirklich erstellen? Sie bekommt die Nummer ${document.getElementById("inv-next").textContent}.`)) return;
        const submit = document.getElementById("ib-submit");
        submit.disabled = true;
        try {
          const { id, number } = await SFDB.takeInvoiceNumber(data);
          resetBuilder();
          await renderInvoices();
          msg.innerHTML = "";
          SFUI.showMessage(msg, `Rechnung Nr. ${number} wurde erstellt und gespeichert.`, "success");
          const links = document.createElement("span");
          links.innerHTML = ` <a href="rechnung.html?manuell=${encodeURIComponent(id)}">Ansehen</a> · <a href="rechnung.html?manuell=${encodeURIComponent(id)}&drucken=1">Als PDF speichern</a>`;
          msg.appendChild(links);
        } finally {
          submit.disabled = false;
        }
      });
    });
    resetBuilder();
    // Sobald die Internet-Zeit da ist, das Datum (falls noch nicht geändert) danach richten
    const firstDate = document.getElementById("ib-date").value;
    SF.timeReady.then(() => {
      const el = document.getElementById("ib-date");
      if (el.value === firstDate) {
        el.value = SF.berlinDateISO();
        updatePreview();
      }
    });
  }

  // ---------- Logo-Farbe & Übersicht „Was müssen wir einkaufen?“ ----------
  // Aus den Produktfotos: auf dunklen Pullis/Shirts (Dunkelblau, Dunkelgrau,
  // Schwarz) ist das Logo weiß, auf hellen (Grau, Weiß) dunkelblau.
  const FALLBACK_HEX = { dunkelblau: "#1c2a4d", dunkelgrau: "#4a4a4a", grau: "#8c8c8c", hellgrau: "#c8c8c8", schwarz: "#1b1b1b", "weiß": "#ffffff", weiss: "#ffffff" };
  function garmentHex(productId, colorName) {
    const p = products.find((x) => x.id === productId);
    const c = p && SF.findColor(p, colorName);
    return (c && c.hex) || FALLBACK_HEX[SF.colorKey(colorName)] || "";
  }
  function logoColor(productId, colorName) {
    const hex = garmentHex(productId, colorName);
    if (!hex) return "";
    const n = parseInt(hex.slice(1), 16);
    const light = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.45;
    return light ? "dunkelblau" : "weiß";
  }
  function logoBadge(productId, colorName) {
    const l = logoColor(productId, colorName);
    return l ? ` <span class="logo-badge logo-${l === "weiß" ? "weiss" : "blau"}">Logo ${l}</span>` : "";
  }

  function renderOrderSummary() {
    const box = document.getElementById("orders-summary");
    if (!box) return;
    const counted = orders;
    if (!counted.length) {
      box.innerHTML = "";
      return;
    }
    // Produkt -> Farbe -> Größe -> Anzahl
    const byProduct = new Map();
    const ink = { "weiß": 0, dunkelblau: 0 };
    counted.forEach((o) =>
      (o.items || []).forEach((i) => {
        const qty = Number(i.qty) || 0;
        const key = i.productId || i.name;
        if (!byProduct.has(key)) byProduct.set(key, { id: i.productId, name: i.name, colors: new Map(), total: 0 });
        const prod = byProduct.get(key);
        const cname = i.color || "–";
        if (!prod.colors.has(cname)) prod.colors.set(cname, new Map());
        const sizes = prod.colors.get(cname);
        sizes.set(i.size, (sizes.get(i.size) || 0) + qty);
        prod.total += qty;
        const l = logoColor(i.productId, i.color);
        if (l) ink[l] += qty;
      })
    );
    const all = [...byProduct.values()].reduce((n, p) => n + p.total, 0);
    const cards = [...byProduct.values()]
      .map((prod) => {
        const p = products.find((x) => x.id === prod.id);
        const used = new Set();
        prod.colors.forEach((sizes) => sizes.forEach((_, sz) => used.add(sz)));
        const order = ((p && p.sizes) || []).filter((sz) => used.has(sz));
        used.forEach((sz) => { if (!order.includes(sz)) order.push(sz); });
        const colTotals = order.map((sz) => [...prod.colors.values()].reduce((n, m) => n + (m.get(sz) || 0), 0));
        const rows = [...prod.colors.entries()]
          .sort((a, b) => a[0].localeCompare(b[0], "de"))
          .map(([cname, sizes]) => {
            const hex = garmentHex(prod.id, cname);
            const sum = [...sizes.values()].reduce((a, b) => a + b, 0);
            return `<tr>
              <th scope="row"><span class="sum-swatch" style="background:${esc(SF.safeColor(hex, "#9e9e9e"))}"></span>${esc(cname)}${logoBadge(prod.id, cname)}</th>
              ${order.map((sz) => `<td>${sizes.get(sz) ? `<strong>${sizes.get(sz)}</strong>` : '<span class="hint">–</span>'}</td>`).join("")}
              <td class="sum-total">${sum}</td>
            </tr>`;
          })
          .join("");
        return `<div class="sum-card">
          <h3>${esc(prod.name)} <span class="sum-count">${prod.total} Stück</span></h3>
          <div class="table-wrap"><table class="sum-table">
            <thead><tr><th>Farbe</th>${order.map((sz) => `<th>${esc(sz)}</th>`).join("")}<th>Gesamt</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><th>Alle Farben</th>${colTotals.map((n) => `<td>${n}</td>`).join("")}<td class="sum-total">${prod.total}</td></tr></tfoot>
          </table></div>
        </div>`;
      })
      .join("");
    // Geld: bezahlt wird bar bei der Abholung -> "abgeholt" = Geld bekommen
    const money = (list) => list.reduce((n, o) => n + (Number(o.total) || 0), 0);
    const paid = counted.filter((o) => o.status === "abgeholt");
    const open = counted.filter((o) => o.status !== "abgeholt");
    const ready = open.filter((o) => o.status === "abholbereit");
    box.innerHTML = `
      <div class="money-grid">
        <div class="money-box money-open">
          <div class="money-label">Noch nicht bekommen</div>
          <div class="money-value">${SF.formatPrice(money(open))}</div>
          <div class="money-sub">${open.length} ${open.length === 1 ? "Bestellung" : "Bestellungen"} noch nicht abgeholt${ready.length ? ` · davon ${SF.formatPrice(money(ready))} schon abholbereit` : ""}</div>
        </div>
        <div class="money-box money-paid">
          <div class="money-label">Schon bekommen</div>
          <div class="money-value">${SF.formatPrice(money(paid))}</div>
          <div class="money-sub">${paid.length} ${paid.length === 1 ? "Bestellung" : "Bestellungen"} abgeholt &amp; bar bezahlt</div>
        </div>
      </div>
      <h2 class="sum-title">Übersicht: Was müssen wir einkaufen?</h2>
      <p class="hint">Alle ${counted.length} Bestellungen zusammengezählt (auch schon abgeholte): <strong>${all} Teile</strong>.
      Druckfarbe: <strong>${ink["weiß"]}×</strong> Logo weiß, <strong>${ink.dunkelblau}×</strong> Logo dunkelblau.</p>
      ${cards}
      <h2 class="sum-title">Alle Bestellungen</h2>`;
  }

  async function renderOrders() {
    const el = document.getElementById("orders-table-body");
    try {
      orders = await SFDB.getAllOrders();
      if (!products.length) products = await SFDB.getProducts().catch(() => []);
    } catch (err) {
      loadError("orders-table-body", 6, err);
      return;
    }
    renderInvoices();
    renderOrderSummary();
    showDeadlineStatus(false).catch(() => {});
    if (orders.length === 0) {
      el.innerHTML = `<tr><td colspan="6" class="table-empty">Noch keine Bestellungen.</td></tr>`;
      return;
    }
    el.innerHTML = orders
      .map((o) => {
        const id = esc(o.id);
        const items = (o.items || [])
          .map((i) => `${Number(i.qty)}x ${esc(i.name)} (${esc(i.size)}${i.color ? ", " + esc(i.color) : ""})${logoBadge(i.productId, i.color)}`)
          .join("<br>");
        return `
        <tr>
          <td>${SF.formatDate(o.date)}<br><span class="hint">#${esc(String(o.id).slice(-6).toUpperCase())}</span></td>
          <td>${esc(o.customerName)}${o.klasse ? " (" + esc(o.klasse) + ")" : ""}${o.phone ? "<br><span class='hint'>Tel: " + esc(o.phone) + "</span>" : ""}${o.username ? "<br><span class='hint'>Konto: " + esc(o.username) + "</span>" : ""}${o.manual ? "<br><span class='manual-badge'>von Hand eingetragen</span>" + (o.note ? "<br><span class='hint'>Notiz: " + esc(o.note) + "</span>" : "") : ""}</td>
          <td>${items}</td>
          <td>${SF.formatPrice(o.total)}</td>
          <td>${SF.pickupBadgeHtml(o.status)}</td>
          <td class="actions-cell">
            ${pickupButtons(o.status, id, "offen")}
            <button class="btn btn-outline btn-small" data-edit-order="${id}">Bearbeiten</button>
            <a class="btn btn-outline btn-small" href="rechnung.html?id=${encodeURIComponent(o.id)}&admin=1">Rechnung</a>
            <button class="btn btn-danger btn-small" data-delete-order="${id}" aria-label="Bestellung #${esc(String(o.id).slice(-6).toUpperCase())} löschen">Löschen</button>
          </td>
        </tr>`;
      })
      .join("");

    el.querySelectorAll("[data-set-status]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          const id = btn.getAttribute("data-id");
          const status = btn.getAttribute("data-set-status");
          const o = orders.find((x) => x.id === id);
          if (!o || !confirmStatus(status, o.status, `Bestellung #${String(o.id).slice(-6).toUpperCase()} von ${o.customerName}`)) return;
          SFUI.hideMessage(document.getElementById("orders-notice"));
          await SFDB.updateOrderStatus(id, status);
          await renderOrders();
          renderStats();
          if (status === "abholbereit" && o && o.manual) {
            SFUI.showMessage(document.getElementById("orders-notice"), `Als abholbereit markiert. Diese Bestellung wurde von Hand eingetragen – bitte ${o.customerName} anrufen${o.phone ? " (Tel: " + o.phone + ")" : ""}.`, "success");
          } else if (status === "abholbereit" && o) {
            await notifyReady("orders-notice", { collection: "orders", orderId: o.id });
          }
        })
      )
    );
    el.querySelectorAll("[data-edit-order]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          const o = orders.find((x) => x.id === btn.getAttribute("data-edit-order"));
          if (o) await openOrderEditor(o, btn.closest("tr"));
        })
      )
    );
    el.querySelectorAll("[data-delete-order]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          const o = orders.find((x) => x.id === btn.getAttribute("data-delete-order"));
          const label = o ? `Bestellung #${String(o.id).slice(-6).toUpperCase()} von ${o.customerName}` : "Diese Bestellung";
          if (!confirm(`${label} wirklich LÖSCHEN?\n\nDas kann man nicht rückgängig machen – auch die Rechnung dazu ist dann weg.`)) return;
          await SFDB.deleteOrder(btn.getAttribute("data-delete-order"));
          await renderOrders();
          renderStats();
        })
      )
    );
  }

  // E-Mail „Deine Bestellung ist abholbereit“ an die Kundschaft. Der Status ist
  // zu diesem Zeitpunkt schon gespeichert; klappt die E-Mail nicht, steht es
  // trotzdem auf der Website – das sagen wir hier deutlich dazu.
  async function notifyReady(noticeId, data) {
    const box = document.getElementById(noticeId);
    if (!SFDB.readyEmailEnabled()) {
      SFUI.showMessage(box, "Als abholbereit markiert. (E-Mail-Benachrichtigung ist noch nicht eingerichtet – die Kundschaft sieht es auf der Website.)", "success");
      return;
    }
    SFUI.showMessage(box, "Als abholbereit markiert – E-Mail wird gesendet …", "success");
    try {
      const r = await SFDB.sendReadyEmail(data);
      const rest = typeof r.heuteNochMoeglich === "number" ? ` (heute noch ${r.heuteNochMoeglich} E-Mails möglich)` : "";
      SFUI.showMessage(
        box,
        r.already
          ? `Als abholbereit markiert. Die E-Mail an ${r.email} wurde gerade eben schon gesendet.`
          : `Als abholbereit markiert und E-Mail an ${r.email} gesendet${rest}.`,
        "success"
      );
    } catch (err) {
      const why = SFDB.errorMessage(err).replace(/[.!]?\s*$/, ".");
      SFUI.showMessage(box, "Als abholbereit markiert, aber die E-Mail konnte nicht gesendet werden: " + why + " Die Kundschaft sieht es trotzdem auf der Website.", "error");
    }
  }

  // Knöpfe für den Abhol-Status. notReady = Status, zu dem „Nicht abholbereit“
  // zurückkehrt („offen“ bei Shop-, „akzeptiert“ bei Spezialbestellungen).
  // Zweite Bestätigung vor jeder Status-Änderung (damit nichts aus Versehen passiert)
  function confirmStatus(newStatus, oldStatus, what) {
    const q = {
      abholbereit:
        oldStatus === "abgeholt"
          ? `${what} wirklich auf „noch nicht abgeholt“ (abholbereit) zurücksetzen?`
          : `${what} wirklich als ABHOLBEREIT markieren?` + (SFDB.readyEmailEnabled() ? "\n\nDie Kundin / der Kunde bekommt dann eine E-Mail." : ""),
      abgeholt: `${what} wirklich als ABGEHOLT markieren?`,
      offen: `${what} wirklich auf NICHT abholbereit zurücksetzen?`,
      akzeptiert:
        oldStatus === "abholbereit"
          ? `${what} wirklich auf NICHT abholbereit zurücksetzen?`
          : `${what} wirklich ANNEHMEN?`,
      abgelehnt: `${what} wirklich ABLEHNEN?`,
    }[newStatus];
    return confirm(q || `${what} wirklich ändern?`);
  }

  function pickupButtons(status, id, notReady) {
    if (status === "abholbereit") {
      return `<button class="btn btn-secondary btn-small" data-set-status="abgeholt" data-id="${id}">Als abgeholt markieren</button>
        <button class="btn btn-outline btn-small" data-set-status="${notReady}" data-id="${id}">Doch nicht abholbereit</button>`;
    }
    if (status === "abgeholt") {
      return `<button class="btn btn-outline btn-small" data-set-status="abholbereit" data-id="${id}">Doch nicht abgeholt</button>`;
    }
    return `<button class="btn btn-secondary btn-small" data-set-status="abholbereit" data-id="${id}">Abholbereit</button>`;
  }

  // ---------- Spezialbestellungen ----------
  let specials = [];

  async function renderSpecial() {
    const el = document.getElementById("special-table-body");
    try {
      specials = await SFDB.getAllSpecialOrders();
    } catch (err) {
      loadError("special-table-body", 7, err);
      return;
    }
    if (specials.length === 0) {
      el.innerHTML = `<tr><td colspan="7" class="table-empty">Noch keine Spezialbestellungen.</td></tr>`;
      return;
    }
    el.innerHTML = specials
      .map((s) => {
        const id = esc(s.id);
        return `
      <tr>
        <td>${SF.formatDate(s.date)}</td>
        <td>${esc(s.name)}${s.klasse ? " (" + esc(s.klasse) + ")" : ""}${s.username ? "<br><span class='hint'>Konto: " + esc(s.username) + "</span>" : ""}</td>
        <td><strong>${esc(s.phone)}</strong></td>
        <td>${esc(s.groesse)} &middot; ${Number(s.menge) || 1}x</td>
        <td>${esc(s.wunsch)}</td>
        <td><div class="badge-row">${SF.specialDecisionBadgeHtml(s.status)} ${SF.pickupBadgeHtml(s.status)}</div></td>
        <td class="actions-cell">
          ${s.status === "offen" || s.status === "abgelehnt" ? `<button class="btn btn-secondary btn-small" data-set-status="akzeptiert" data-id="${id}">Annehmen</button>` : ""}
          ${s.status === "offen" || s.status === "akzeptiert" ? `<button class="btn btn-outline btn-small" data-set-status="abgelehnt" data-id="${id}">Ablehnen</button>` : ""}
          ${s.status === "offen" || s.status === "abgelehnt" ? "" : pickupButtons(s.status, id, "akzeptiert")}
          ${SFDB.invoicesLive() ? `<button class="btn btn-outline btn-small" data-invoice-special="${id}">Rechnung erstellen</button>` : ""}
          <button class="btn btn-danger btn-small" data-delete-special="${id}">Löschen</button>
        </td>
      </tr>`;
      })
      .join("");

    el.querySelectorAll("[data-set-status]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          const id = btn.getAttribute("data-id");
          const status = btn.getAttribute("data-set-status");
          const o = specials.find((x) => x.id === id);
          if (!o || !confirmStatus(status, o.status, `Spezialbestellung von ${o.name}`)) return;
          SFUI.hideMessage(document.getElementById("special-notice"));
          await SFDB.updateSpecialOrderStatus(id, status);
          await renderSpecial();
          renderStats();
          if (status === "abholbereit" && o) {
            await notifyReady("special-notice", { collection: "specialOrders", orderId: o.id });
          }
        })
      )
    );
    el.querySelectorAll("[data-invoice-special]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const s = specials.find((x) => x.id === btn.getAttribute("data-invoice-special"));
        if (s) fillBuilderFromSpecial(s);
      })
    );
    el.querySelectorAll("[data-delete-special]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          if (!confirm("Diese Spezialbestellung wirklich LÖSCHEN?\n\nDas kann man nicht rückgängig machen.")) return;
          await SFDB.deleteSpecialOrder(btn.getAttribute("data-delete-special"));
          await renderSpecial();
          renderStats();
        })
      )
    );
  }

  // ---------- Bewertungen ----------
  let reviews = [];
  async function renderReviewsAdmin() {
    const el = document.getElementById("reviews-table-body");
    try {
      reviews = await SFDB.getReviews();
    } catch (err) {
      loadError("reviews-table-body", 5, err);
      return;
    }
    if (reviews.length === 0) {
      el.innerHTML = `<tr><td colspan="5" class="table-empty">Noch keine Bewertungen.</td></tr>`;
      return;
    }
    el.innerHTML = reviews
      .map((r) => {
        const rating = Math.max(0, Math.min(5, Number(r.rating) || 0));
        return `
      <tr>
        <td>${SF.formatDate(r.date)}</td>
        <td>${esc(r.name || "Anonym")}</td>
        <td>${rating ? `<span role="img" aria-label="${rating} von 5 Sternen">${"★".repeat(rating)}${"☆".repeat(5 - rating)}</span>` : "&ndash;"}</td>
        <td>${esc(r.comment)}</td>
        <td class="actions-cell"><button class="btn btn-danger btn-small" data-delete-review="${esc(r.id)}">Löschen</button></td>
      </tr>`;
      })
      .join("");

    el.querySelectorAll("[data-delete-review]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          if (!confirm("Diese Bewertung wirklich LÖSCHEN?\n\nDas kann man nicht rückgängig machen.")) return;
          await SFDB.deleteReview(btn.getAttribute("data-delete-review"));
          await renderReviewsAdmin();
          renderStats();
        })
      )
    );
  }

  // ---------- Kund:innen ----------
  let users = [];
  async function renderUsers() {
    const el = document.getElementById("users-table-body");
    try {
      users = await SFDB.getUsers();
    } catch (err) {
      loadError("users-table-body", 3, err);
      return;
    }
    if (users.length === 0) {
      el.innerHTML = `<tr><td colspan="3" class="table-empty">Noch keine registrierten Kund:innen.</td></tr>`;
      return;
    }
    el.innerHTML = users
      .map(
        (u) => `
      <tr>
        <td>${SF.formatDate(u.createdAt)}</td>
        <td>${esc(u.username)}</td>
        <td>${esc(u.email)}</td>
      </tr>`
      )
      .join("");
  }

  // ---------- Stats ----------
  function renderStats() {
    document.getElementById("stat-products").textContent = products.length;
    document.getElementById("stat-orders").textContent = orders.filter((o) => o.status === "offen").length;
    document.getElementById("stat-special").textContent = specials.filter((s) => s.status === "offen").length;
    document.getElementById("stat-reviews").textContent = reviews.length;
    document.getElementById("stat-users").textContent = users.length;
  }

  async function renderAll() {
    await Promise.all([renderProducts(), renderOrders(), renderSpecial(), renderReviewsAdmin(), renderUsers(), renderAdmins()]);
    renderStats();
  }

  // Neue Bestellungen von selbst anzeigen: jede Minute und beim Zurückkommen
  // zum Tab die Bestellungen neu laden (nur lesen, es wird nichts geändert).
  let lastOrdersRefresh = Date.now();
  async function refreshOrdersQuietly(force) {
    const dash = document.getElementById("admin-dashboard");
    if (!dash || dash.classList.contains("hidden") || document.visibilityState !== "visible") return;
    if (!force && Date.now() - lastOrdersRefresh < 5000) return;
    if (document.getElementById("order-edit-row")) return; // gerade wird eine Bestellung bearbeitet
    lastOrdersRefresh = Date.now();
    await renderOrders();
    renderStats();
  }
  document.addEventListener("visibilitychange", () => refreshOrdersQuietly(false));
  window.addEventListener("focus", () => refreshOrdersQuietly(false));
  setInterval(() => refreshOrdersQuietly(true), 60000);

  // ---------- Einstellungen ----------
  // ---------- Bestellung von Hand eintragen ----------
  async function manualProducts() {
    if (!products.length) products = await SFDB.getProducts().catch(() => []);
    return products.filter((p) => p.active !== false);
  }
  async function addManualRow(wrap = document.getElementById("manual-items"), preset = null, onChange = updateManualTotal) {
    const list = await manualProducts();
    if (preset && !list.some((p) => p.id === preset.productId)) {
      const gone = products.find((p) => p.id === preset.productId);
      if (gone) list.push(gone); // Produkt ist inzwischen versteckt, soll aber auswählbar bleiben
    }
    const row = document.createElement("div");
    row.className = "manual-row";
    row.innerHTML = `
      <div class="field"><label>Produkt</label><select data-m="product">${list.map((p) => `<option value="${esc(p.id)}">${esc(p.name.replace(/\s*[–-]\s*Montessori-Schule Dietramszell\s*$/i, ""))} (${SF.formatPrice(p.price)})</option>`).join("")}</select></div>
      <div class="field"><label>Farbe</label><select data-m="color"></select></div>
      <div class="field"><label>Größe</label><select data-m="size"></select></div>
      <div class="field"><label>Anzahl</label><input type="number" data-m="qty" min="1" max="50" value="1" inputmode="numeric"></div>
      <button type="button" class="btn btn-outline btn-small manual-remove" aria-label="Artikel entfernen">✕</button>`;
    wrap.appendChild(row);
    const fill = () => {
      const p = list.find((x) => x.id === row.querySelector('[data-m="product"]').value);
      const colors = p ? SF.productColors(p) : [];
      const colorSel = row.querySelector('[data-m="color"]');
      colorSel.innerHTML = colors.length
        ? colors.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}${logoColor(p.id, c.name) ? " (Logo " + logoColor(p.id, c.name) + ")" : ""}</option>`).join("")
        : `<option value="">–</option>`;
      colorSel.disabled = !colors.length;
      row.querySelector('[data-m="size"]').innerHTML = ((p && p.sizes) || []).map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
      updateManualTotal();
    };
    row.querySelector('[data-m="product"]').addEventListener("change", fill);
    row.querySelector('[data-m="qty"]').addEventListener("input", onChange);
    row.querySelector(".manual-remove").addEventListener("click", () => {
      if (wrap.children.length > 1) row.remove();
      onChange();
    });
    if (preset) row.querySelector('[data-m="product"]').value = preset.productId;
    fill();
    if (preset) {
      if (preset.color) row.querySelector('[data-m="color"]').value = preset.color;
      row.querySelector('[data-m="size"]').value = preset.size;
      row.querySelector('[data-m="qty"]').value = preset.qty;
      onChange();
    }
  }
  function readManualItems(wrap = document.getElementById("manual-items")) {
    return [...wrap.querySelectorAll(".manual-row")].map((row) => ({
      productId: row.querySelector('[data-m="product"]').value,
      color: row.querySelector('[data-m="color"]').value,
      size: row.querySelector('[data-m="size"]').value,
      qty: Math.max(0, Math.min(50, parseInt(row.querySelector('[data-m="qty"]').value, 10) || 0)),
    }));
  }
  function itemsSum(items) {
    return items.reduce((n, i) => {
      const p = products.find((x) => x.id === i.productId);
      return n + (p ? p.price * i.qty : 0);
    }, 0);
  }
  function updateManualTotal() {
    document.getElementById("manual-total").textContent = SF.formatPrice(itemsSum(readManualItems()));
  }

  // ---------- Bestellung bearbeiten (z. B. andere Farbe/Größe gewünscht) ----------
  async function openOrderEditor(o, tr) {
    const old = document.getElementById("order-edit-row");
    if (old) old.remove();
    const er = document.createElement("tr");
    er.id = "order-edit-row";
    er.innerHTML = `<td colspan="6"><div class="order-edit">
      <h3>Bestellung #${esc(String(o.id).slice(-6).toUpperCase())} bearbeiten</h3>
      <div class="order-edit-fields">
        <div class="field"><label for="edit-name">Name</label><input type="text" id="edit-name" maxlength="60" value="${esc(o.customerName || "")}"></div>
        <div class="field"><label for="edit-klasse">Klasse</label><input type="text" id="edit-klasse" maxlength="20" value="${esc(o.klasse || "")}"></div>
        <div class="field"><label for="edit-phone">Telefon</label><input type="tel" id="edit-phone" maxlength="25" value="${esc(o.phone || "")}"></div>
      </div>
      <div id="edit-items"></div>
      <button type="button" class="btn btn-outline btn-small" id="edit-add-item">+ weiteren Artikel</button>
      <p class="manual-total">Neue Summe: <strong id="edit-total"></strong> <span class="hint">(vorher ${SF.formatPrice(o.total)})</span></p>
      <button type="button" class="btn btn-primary" id="edit-save">Änderungen speichern</button>
      <button type="button" class="btn btn-outline" id="edit-cancel">Abbrechen</button>
      <div id="edit-message" class="form-message hidden"></div>
    </div></td>`;
    tr.insertAdjacentElement("afterend", er);
    const wrap = document.getElementById("edit-items");
    const upd = () => (document.getElementById("edit-total").textContent = SF.formatPrice(itemsSum(readManualItems(wrap))));
    for (const i of o.items || []) await addManualRow(wrap, { productId: i.productId, color: i.color || "", size: i.size, qty: Number(i.qty) || 1 }, upd);
    if (!wrap.children.length) await addManualRow(wrap, null, upd);
    upd();
    document.getElementById("edit-add-item").addEventListener("click", () => addManualRow(wrap, null, upd));
    document.getElementById("edit-cancel").addEventListener("click", () => er.remove());
    document.getElementById("edit-save").addEventListener("click", () =>
      guarded(async () => {
        const msg = document.getElementById("edit-message");
        const customerName = SF.clampText(document.getElementById("edit-name").value, 60);
        const klasse = SF.clampText(document.getElementById("edit-klasse").value, 20);
        const phone = SF.clampText(document.getElementById("edit-phone").value, 25);
        const items = readManualItems(wrap);
        let error = null;
        if (customerName.length < 2) error = "Bitte den Namen eintragen.";
        else if (!klasse) error = "Bitte die Klasse eintragen.";
        else if (!/^[0-9 +()/-]{6,25}$/.test(phone)) error = "Bitte eine gültige Telefonnummer eintragen.";
        else if (!items.length || items.some((i) => !i.productId || !i.size || i.qty < 1)) error = "Bitte bei jedem Artikel Produkt, Größe und Anzahl auswählen.";
        if (error) {
          SFUI.showMessage(msg, error, "error");
          return;
        }
        const lines = items.map((i) => {
          const p = products.find((x) => x.id === i.productId);
          return `${i.qty}x ${p ? p.name : "?"} (${i.size}${i.color ? ", " + i.color : ""})`;
        });
        if (!confirm(`Bestellung #${String(o.id).slice(-6).toUpperCase()} von ${o.customerName} so ändern?\n\n${lines.join("\n")}\n\nNeue Summe: ${document.getElementById("edit-total").textContent}` + (o.status === "abgeholt" ? "\n\nAchtung: Diese Bestellung ist schon abgeholt." : ""))) return;
        try {
          await SFDB.updateOrder(o.id, { customerName, klasse, phone, items });
          er.remove();
          await renderOrders();
          renderStats();
          SFUI.showMessage(document.getElementById("orders-notice"), `Bestellung #${String(o.id).slice(-6).toUpperCase()} wurde geändert. Die Rechnung zeigt jetzt automatisch die neuen Artikel.`, "success");
        } catch (err) {
          SFUI.showMessage(msg, SFDB.errorMessage(err), "error");
        }
      })
    );
  }
  function setupManualOrder() {
    const form = document.getElementById("manual-form");
    const msg = document.getElementById("manual-message");
    document.getElementById("manual-add-item").addEventListener("click", () => addManualRow());
    document.querySelector('[data-tab="manual"]').addEventListener("click", () => {
      if (!document.querySelector("#manual-items .manual-row")) addManualRow();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      guarded(async () => {
        const customerName = SF.clampText(document.getElementById("manual-name").value, 60);
        const klasse = SF.clampText(document.getElementById("manual-klasse").value, 20);
        const phone = SF.clampText(document.getElementById("manual-phone").value, 25);
        const note = SF.clampText(document.getElementById("manual-note").value, 300);
        const items = readManualItems();
        let error = null;
        if (customerName.length < 2) error = "Bitte den Namen eintragen.";
        else if (!klasse) error = "Bitte die Klasse eintragen (oder z. B. „Eltern“).";
        else if (!/^[0-9 +()/-]{6,25}$/.test(phone)) error = "Bitte eine gültige Telefonnummer eintragen.";
        else if (!items.length || items.some((i) => !i.productId || !i.size || i.qty < 1)) error = "Bitte bei jedem Artikel Produkt, Größe und Anzahl auswählen.";
        if (error) {
          SFUI.showMessage(msg, error, "error");
          return;
        }
        const lines = items.map((i) => {
          const p = products.find((x) => x.id === i.productId);
          return `${i.qty}x ${p ? p.name : "?"} (${i.size}${i.color ? ", " + i.color : ""})`;
        });
        if (!confirm(`Bestellung für ${customerName} speichern?\n\n${lines.join("\n")}\n\nSumme: ${document.getElementById("manual-total").textContent}`)) return;
        const btn = document.getElementById("manual-submit");
        btn.disabled = true;
        try {
          const order = await SFDB.placeOrder({ customerName, klasse, phone, items, invoiceByEmail: false, manual: true, note });
          form.reset();
          document.getElementById("manual-items").innerHTML = "";
          await addManualRow();
          SFUI.showMessage(msg, `Gespeichert: Bestellung #${String(order.id).slice(-6).toUpperCase()} für ${customerName} (${SF.formatPrice(order.total)}). Sie steht jetzt unter „Bestellungen“.`, "success");
          await renderOrders();
          renderStats();
        } catch (err) {
          SFUI.showMessage(msg, SFDB.errorMessage(err), "error");
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  // ---------- Admins ----------
  async function renderAdmins() {
    const me = SFDB.currentUser() || {};
    const main = (window.SF_ADMIN_EMAILS || [])[0] || "";
    document.getElementById("main-admin-email").textContent = main;
    document.getElementById("add-admin-card").classList.toggle("hidden", !me.isMainAdmin);
    document.getElementById("admins-main-only").classList.toggle("hidden", !!me.isMainAdmin);
    const el = document.getElementById("admins-table-body");
    let list = [];
    try {
      list = await SFDB.listAdmins();
    } catch (err) {
      el.innerHTML = `<tr><td colspan="4" class="table-empty">${esc(err && err.code === "permission-denied" ? "Die Admin-Liste geht erst, wenn die neuen Datenbank-Regeln veröffentlicht sind." : SFDB.errorMessage(err))}</td></tr>`;
      return;
    }
    const rows = [`<tr><td>${esc(main)}</td><td>Hauptkonto</td><td>–</td><td><span class="hint">immer Admin</span></td></tr>`].concat(
      list.map((a) => `<tr>
        <td>${esc(a.email)}</td><td>${esc(a.name || "")}</td><td>${a.addedAt ? SF.formatDate(a.addedAt) : ""}</td>
        <td>${me.isMainAdmin ? `<button class="btn btn-danger btn-small" data-remove-admin="${esc(a.email)}">Entfernen</button>` : ""}</td>
      </tr>`)
    );
    el.innerHTML = rows.join("");
    el.querySelectorAll("[data-remove-admin]").forEach((btn) =>
      btn.addEventListener("click", () =>
        guarded(async () => {
          const email = btn.getAttribute("data-remove-admin");
          if (!confirm(`${email} als Admin entfernen?\n\nDas Konto bleibt bestehen (man kann damit weiter im Shop bestellen), aber der Admin-Bereich geht dann nicht mehr.`)) return;
          await SFDB.removeAdmin(email);
          SFUI.showMessage(document.getElementById("admins-message"), `${email} ist kein Admin mehr.`, "success");
          await renderAdmins();
        })
      )
    );
  }
  function setupAdmins() {
    const form = document.getElementById("add-admin-form");
    const msg = document.getElementById("add-admin-message");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      guarded(async () => {
        const name = SF.clampText(document.getElementById("new-admin-name").value, 40);
        const email = SF.clampText(document.getElementById("new-admin-email").value, 100).toLowerCase();
        const pw = document.getElementById("new-admin-password").value;
        const pw2 = document.getElementById("new-admin-password2").value;
        let error = null;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) error = "Bitte eine gültige E-Mail-Adresse eingeben.";
        else if (pw.length < 8) error = "Das Passwort muss mindestens 8 Zeichen haben.";
        else if (pw !== pw2) error = "Die Passwörter stimmen nicht überein.";
        if (error) {
          SFUI.showMessage(msg, error, "error");
          return;
        }
        if (!confirm(`${email} als Admin hinzufügen?\n\nDiese Person kann dann alle Bestellungen sehen und ändern.`)) return;
        const btn = document.getElementById("add-admin-submit");
        btn.disabled = true;
        try {
          const res = await SFDB.addAdmin({ email, password: pw, name });
          form.reset();
          SFUI.showMessage(
            msg,
            res.existed
              ? `${email} ist jetzt Admin. Diese Adresse hatte schon ein Konto – die Person meldet sich mit ihrem bisherigen Passwort an (das eingegebene Passwort wurde nicht übernommen).`
              : `${email} ist jetzt Admin. Die Person bekommt eine E-Mail zum Bestätigen (auch im Spam nachsehen) und kann sich danach hier anmelden.`,
            "success"
          );
          await renderAdmins();
        } catch (err) {
          SFUI.showMessage(msg, SFDB.errorMessage(err), "error");
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  // ---------- Bestellschluss ----------
  const TZ = "Europe/Berlin";
  // "2026-12-16" + "23:59" (Uhrzeit in Deutschland) -> echter Zeitpunkt
  function berlinToDate(dateStr, timeStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const [h, mi] = (timeStr || "23:59").split(":").map(Number);
    const guess = Date.UTC(y, m - 1, d, h, mi, 59);
    const shownInBerlin = (t) => Date.parse(new Date(t).toLocaleString("sv-SE", { timeZone: TZ }).replace(" ", "T") + "Z");
    let t = guess - (shownInBerlin(guess) - guess);
    t = guess - (shownInBerlin(t) - t); // Sommer-/Winterzeit genau treffen
    return new Date(t);
  }
  function deadlineLong(d) {
    return d.toLocaleString("de-DE", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " Uhr";
  }
  async function deadlineStatusText(fresh) {
    const st = await SFDB.getShopSettings(fresh);
    await SF.timeReady;
    const d = st.orderDeadline;
    if (!d) return { text: "Kein Bestellschluss eingestellt – der Shop ist immer offen.", cls: "" , d };
    if (SF.now() > d) return { text: `Shop ist ZU. Bestellschluss war ${deadlineLong(d)}.`, cls: "is-closed", d };
    const dayNo = (x) => Date.parse(x.toLocaleDateString("sv-SE", { timeZone: TZ }));
    const days = Math.round((dayNo(d) - dayNo(SF.now())) / 864e5);
    return { text: `Shop ist offen bis ${deadlineLong(d)}${days > 1 ? ` (noch ${days} Tage)` : days === 1 ? " (morgen ist der letzte Tag)" : " (heute ist der letzte Tag)"}.`, cls: "is-open", d };
  }
  async function showDeadlineStatus(fresh) {
    const info = await deadlineStatusText(fresh);
    ["deadline-status", "orders-deadline-line"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = (id === "orders-deadline-line" ? "Bestellschluss: " : "") + info.text;
      el.className = "deadline-status " + info.cls;
    });
    return info;
  }
  async function setupDeadline() {
    const msg = document.getElementById("deadline-message");
    const dateEl = document.getElementById("deadline-date");
    const timeEl = document.getElementById("deadline-time");
    const info = await showDeadlineStatus(true);
    if (info.d) {
      dateEl.value = info.d.toLocaleDateString("sv-SE", { timeZone: TZ });
      timeEl.value = info.d.toLocaleTimeString("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
    }
    document.getElementById("deadline-save").addEventListener("click", () =>
      guarded(async () => {
        if (!dateEl.value) {
          SFUI.showMessage(msg, "Bitte ein Datum auswählen.", "error");
          return;
        }
        const d = berlinToDate(dateEl.value, timeEl.value || "23:59");
        const past = d < SF.now();
        if (!confirm(`Bestellschluss auf ${deadlineLong(d)} setzen?` + (past ? "\n\nAchtung: Das ist schon vorbei – der Shop ist dann SOFORT zu." : ""))) return;
        try {
          await SFDB.setOrderDeadline(d);
          SFUI.showMessage(msg, "Gespeichert.", "success");
        } catch (e) {
          SFUI.showMessage(msg, SFDB.errorMessage(e), "error");
        }
        await showDeadlineStatus(true);
      })
    );
    document.getElementById("deadline-clear").addEventListener("click", () =>
      guarded(async () => {
        if (!confirm("Bestellschluss entfernen? Dann kann man wieder jederzeit bestellen.")) return;
        try {
          await SFDB.setOrderDeadline(null);
          dateEl.value = "";
          SFUI.showMessage(msg, "Entfernt – der Shop ist jetzt immer offen.", "success");
        } catch (e) {
          SFUI.showMessage(msg, SFDB.errorMessage(e), "error");
        }
        await showDeadlineStatus(true);
      })
    );
  }

  // ---------- Export als Excel-Datei (CSV) – nur lesen ----------
  function csvCell(v) {
    let t = v === undefined || v === null ? "" : String(v);
    // Schutz: Excel soll nichts als Formel ausführen
    if (/^[=@\t\r]/.test(t) || /^[+-](?![\d\s()/]*$)/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  }
  function downloadCsv(name, header, rows) {
    const text = "\ufeff" + [header, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  const euro = (n) => (Number(n) || 0).toFixed(2).replace(".", ",");
  const STATUS = { offen: "nicht abholbereit", abholbereit: "abholbereit", abgeholt: "abgeholt", angenommen: "angenommen", abgelehnt: "abgelehnt" };
  function setupExport() {
    const msg = document.getElementById("export-message");
    const today = () => SF.berlinDateISO();
    document.getElementById("export-orders-btn").addEventListener("click", () =>
      guarded(async () => {
        try {
          const list = await SFDB.getAllOrders();
          if (!products.length) products = await SFDB.getProducts().catch(() => []);
          const rows = [];
          list.forEach((o) =>
            (o.items || []).forEach((i) =>
              rows.push([
                SF.formatDate(o.date), "#" + String(o.id).slice(-6).toUpperCase(), SFInvoice.number(o),
                o.customerName, o.klasse, o.phone, o.manual ? "von Hand eingetragen" : o.username, STATUS[o.status] || o.status,
                i.name, i.color, logoColor(i.productId, i.color), i.size, Number(i.qty) || 0,
                euro(i.price), euro((Number(i.price) || 0) * (Number(i.qty) || 0)), euro(o.total),
              ])
            )
          );
          downloadCsv(`Bestellungen_${today()}.csv`,
            ["Datum", "Bestellnr.", "Rechnungsnr.", "Name", "Klasse", "Telefon", "Konto", "Status", "Produkt", "Farbe", "Logo", "Größe", "Menge", "Einzelpreis €", "Zeile €", "Bestellung gesamt €"],
            rows);
          SFUI.showMessage(msg, `${list.length} Bestellungen (${rows.length} Zeilen) heruntergeladen.`, "success");
        } catch (e) {
          SFUI.showMessage(msg, SFDB.errorMessage(e), "error");
        }
      })
    );
    document.getElementById("export-special-btn").addEventListener("click", () =>
      guarded(async () => {
        try {
          const list = await SFDB.getAllSpecialOrders();
          downloadCsv(`Spezialbestellungen_${today()}.csv`,
            ["Datum", "Bestellnr.", "Name", "Klasse", "Telefon", "Konto", "Status", "Größe", "Menge", "Wunsch"],
            list.map((o) => [SF.formatDate(o.date), "#" + String(o.id).slice(-6).toUpperCase(), o.name, o.klasse, o.phone, o.username, STATUS[o.status] || o.status, o.groesse, o.menge, o.wunsch]));
          SFUI.showMessage(msg, `${list.length} Spezialbestellungen heruntergeladen.`, "success");
        } catch (e) {
          SFUI.showMessage(msg, SFDB.errorMessage(e), "error");
        }
      })
    );
  }

  function setupSettings() {
    setupManualOrder();
    setupAdmins();
    setupDeadline();
    setupExport();
    const msg = document.getElementById("password-message");
    document.getElementById("admin-reset-btn").addEventListener("click", async () => {
      const user = SFDB.currentUser();
      if (!user) return;
      try {
        await SFDB.resetPassword(user.email);
        SFUI.showMessage(msg, "Wir haben dir einen Link an " + user.email + " geschickt (auch im Spam-Ordner nachsehen).", "success");
      } catch (err) {
        SFUI.showMessage(msg, SFDB.errorMessage(err), "error");
      }
    });
    document.getElementById("logout-btn").addEventListener("click", async () => {
      await SFDB.logout();
      showLogin();
    });
    document.getElementById("refresh-btn").addEventListener("click", () => guarded(renderAll));
  }

  async function setup() {
    setupLogin();
    setupTabs();
    setupProductForm();
    setupInvoiceTools();
    setupSettings();
    watchIdle();
    await SFDB.ready;
    await handleAuthState(SFDB.currentUser());
  }

  document.addEventListener("DOMContentLoaded", setup);
})();
