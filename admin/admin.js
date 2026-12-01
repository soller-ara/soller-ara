(() => {
  const API = String(window.SOLLER_ARA_ADMIN_API || "").replace(/\/$/, "");
  const TOKEN_KEY = "sollerAraAdminSession";
  const SOCIAL_LINKS_KEY = "sollerAraPendingSocialLinks";
  const SOCIAL_LINK_POLL_INTERVAL = 10000;
  const SOCIAL_LINK_CHECK_WINDOW = 10 * 60 * 1000;

  const loginView = document.getElementById("loginView");
  const adminView = document.getElementById("adminView");
  const loginForm = document.getElementById("loginForm");
  const loginMessage = document.getElementById("loginMessage");
  const setupMessage = document.getElementById("setupMessage");
  const logoutButton = document.getElementById("logoutButton");
  const refreshButton = document.getElementById("refreshButton");
  const refreshAdminPageButton = document.getElementById("refreshAdminPageButton");
  const systemCheckButton = document.getElementById("systemCheckButton");
  const systemCheckResult = document.getElementById("systemCheckResult");
  const publishForm = document.getElementById("publishForm");
  const publishMessage = document.getElementById("publishMessage");
  const moderationMessage = document.getElementById("moderationMessage");
  const postSearch = document.getElementById("postSearch");
  const previewTitle = document.getElementById("previewTitle");
  const previewBody = document.getElementById("previewBody");
  const publishHeading = document.getElementById("publishHeading");
  const editModeNote = document.getElementById("editModeNote");
  const publishSubmitButton = document.getElementById("publishSubmitButton");
  const cancelEditButton = document.getElementById("cancelEditButton");
  const facebookInput = publishForm.querySelector('input[name="facebook"]');
  const instagramInput = publishForm.querySelector('input[name="instagram"]');
  const socialLinkForm = document.getElementById("socialLinkForm");
  const socialLinkMessage = document.getElementById("socialLinkMessage");
  const socialLinkHeading = document.getElementById("socialLinkHeading");
  const socialLinkEditNote = document.getElementById("socialLinkEditNote");
  const socialLinkSubmitButton = document.getElementById("socialLinkSubmitButton");
  const cancelSocialLinkEditButton = document.getElementById("cancelSocialLinkEditButton");
  const socialLinkList = document.getElementById("socialLinkList");
  const socialLinkPendingList = document.getElementById("socialLinkPendingList");
  const socialLinkActionMessage = document.getElementById("socialLinkActionMessage");
  const refreshSocialLinkListButton = document.getElementById("refreshSocialLinkListButton");

  let statusPayload = null;
  let editPostId = "";
  let socialLinkEditPostId = "";
  const pendingModerations = new Map();
  const pendingSocialLinks = restorePendingSocialLinks();
  let socialLinkPoll = null;
  let moderationPostsNeedRefresh = false;

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  }

  function setToken(token) {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  }

  function setMessage(element, text, kind = "") {
    element.textContent = text || "";
    element.className = "message" + (kind ? " " + kind : "");
  }


  async function readRepositoryState() {
    if (window.SOLLER_ARA_READ_JSON) {
      const [posts, moderation] = await Promise.all([
        window.SOLLER_ARA_READ_JSON("data/posts.json"),
        window.SOLLER_ARA_READ_JSON("data/moderation.json"),
      ]);
      return validateRepositoryState(posts, moderation);
    }
    const stamp = Date.now();
    const [postsResponse, moderationResponse] = await Promise.all([
      fetch("../data/posts.json?v=" + stamp, { cache: "no-store" }),
      fetch("../data/moderation.json?v=" + stamp, { cache: "no-store" }),
    ]);

    if (!postsResponse.ok || !moderationResponse.ok) {
      throw new Error("No se ha podido leer el estado público actualizado.");
    }

    const [posts, moderation] = await Promise.all([
      postsResponse.json(),
      moderationResponse.json(),
    ]);

    return validateRepositoryState(posts, moderation);
  }

  function validateRepositoryState(posts, moderation) {
    if (!Array.isArray(posts?.posts) || posts.posts.some((post) => !post || typeof post !== "object" || Array.isArray(post)
          || typeof post.id !== "string" || !post.id.trim())
        || new Set(posts.posts.map((post) => post.id)).size !== posts.posts.length
        || ("post_count" in posts && posts.post_count !== posts.posts.length)
        || !Array.isArray(moderation?.hidden_post_ids)
        || moderation.hidden_post_ids.some((id) => typeof id !== "string" || !id.trim())) {
      throw new Error("Los datos recibidos no son válidos. No se ha confirmado ningún cambio.");
    }
    return { posts, moderation };
  }

  async function mergePublicState(data) {
    const publicState = await readRepositoryState();
    data.posts = publicState.posts;
    data.moderation = publicState.moderation;
    return data;
  }

  async function api(path, options = {}) {
    if (!API) throw new Error("Backend de Administración no configurado.");

    const headers = new Headers(options.headers || {});
    headers.set("Content-Type", "application/json");
    const token = getToken();
    if (token) headers.set("Authorization", "Bearer " + token);

    const response = await fetch(API + path, {
      ...options,
      headers,
      mode: "cors",
      cache: "no-store",
    });

    let payload = {};
    try { payload = await response.json(); } catch (_) {}

    if (response.status === 401) {
      setToken("");
      showLogin();
      throw Object.assign(new Error(payload.error || "La sesión ha caducado."), { status: 401 });
    }

    if (!response.ok) {
      throw Object.assign(new Error(payload.error || "Error de Administración (" + response.status + ")."),
        { status: response.status });
    }

    return payload;
  }

  function showLogin() {
    loginView.hidden = false;
    adminView.hidden = true;
  }

  function showAdmin() {
    loginView.hidden = true;
    adminView.hidden = false;
    renderPendingSocialLinks();
    scheduleSocialLinkCheck();
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function safeLinkUrl(value) {
    try {
      const url = new URL(String(value || ""));
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function formatDate(value) {
    if (!value) return "—";
    try {
      return new Intl.DateTimeFormat("es-ES", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(value));
    } catch (_) {
      return value;
    }
  }

  function renderMetrics(data) {
    window.SOLLER_ARA_RENDER_COLLECTION_HEALTH?.(data.posts);
    const posts = Array.isArray(data.posts?.posts) ? data.posts.posts : [];
    const sources = Array.isArray(data.posts?.source_status) ? data.posts.source_status : [];
    const failedSources = sources.filter((item) => item.ok === false).length;
    const ownPosts = posts.filter((item) => item.source_type === "own").length;

    document.getElementById("metrics").innerHTML = [
      ["Publicaciones", posts.length],
      ["Contenido propio", ownPosts],
      ["Fuentes con error", failedSources],
      ["Última revisión de fuentes", formatDate(data.posts?.sources_checked_at)],
    ].map(([label, value]) => `
      <div class="metric">
        <span>${escapeHtml(label)}</span>
        <strong>${escapeHtml(value)}</strong>
      </div>
    `).join("");
  }

  function renderSources(data) {
    const sources = Array.isArray(data.posts?.source_status) ? data.posts.source_status : [];
    const target = document.getElementById("sourceStatus");

    if (!sources.length) {
      target.innerHTML = '<p class="empty">Sin datos de fuentes.</p>';
      return;
    }

    target.innerHTML = sources.map((item) => `
      <div class="status-line">
        <div>
          <strong>${escapeHtml(item.name || item.source_id || "Fuente")}</strong><br />
          <small>${escapeHtml(item.method || "")} · ${escapeHtml(item.count ?? 0)} publicaciones</small>
        </div>
        <span class="${item.ok ? "ok" : "bad"}">${item.ok ? "OK" : "ERROR"}</span>
      </div>
    `).join("");
  }

  function renderSocial(data) {
    const statuses = Array.isArray(data.posts?.social_integration_status)
      ? data.posts.social_integration_status
      : [];
    const log = Array.isArray(data.socialLog?.entries) ? data.socialLog.entries : [];
    const target = document.getElementById("socialStatus");

    const latestByPlatform = {};
    for (const entry of log) {
      const platform = entry.platform || "social";
      if (!latestByPlatform[platform] || new Date(entry.recorded_at) > new Date(latestByPlatform[platform].recorded_at)) {
        latestByPlatform[platform] = entry;
      }
    }

    const blocks = [];

    for (const item of statuses) {
      blocks.push(`
        <div class="status-line">
          <div><strong>${escapeHtml(item.name || item.source_id || "Meta")}</strong><br />
          <small>${escapeHtml(item.error || item.status || "")}</small></div>
          <span class="${item.ok ? "ok" : item.error ? "bad" : "pending"}">${item.ok ? "OK" : item.error ? "ERROR" : "PENDIENTE"}</span>
        </div>
      `);
    }

    for (const [platform, entry] of Object.entries(latestByPlatform)) {
      const pending = ["deferred", "publishing", "verification_required"].includes(entry.status);
      const labels = {success: "PUBLICADO", error: "ERROR", deferred: "APLAZADO",
        publishing: "COMPROBANDO", verification_required: "PENDIENTE DE CONFIRMACIÓN"};
      blocks.push(`
        <div class="status-line">
          <div><strong>Última publicación ${escapeHtml(platform)}</strong><br />
          <small>${escapeHtml(formatDate(entry.recorded_at))}</small></div>
          <span class="${entry.status === "success" ? "ok" : pending ? "pending" : "bad"}">${escapeHtml(labels[entry.status] || entry.status || "")}</span>
        </div>
      `);
    }

    target.innerHTML = blocks.length ? blocks.join("") : '<p class="empty">Sin actividad social registrada.</p>';
  }

  function filteredPosts() {
    const posts = Array.isArray(statusPayload?.posts?.posts) ? statusPayload.posts.posts : [];
    const query = String(postSearch.value || "").trim().toLocaleLowerCase("es");
    if (!query) return posts;
    return posts.filter((post) => {
      const haystack = [post.title, post.summary, post.source, post.category].join(" ").toLocaleLowerCase("es");
      return haystack.includes(query);
    });
  }

  function renderPosts() {
    moderationPostsNeedRefresh = false;
    window.SOLLER_ARA_EDITORIAL_GUIDE?.setPosts?.(statusPayload?.posts?.posts || []);
    const target = document.getElementById("postList");
    const posts = filteredPosts().slice(0, 120);

    if (!posts.length) {
      target.innerHTML = '<p class="empty">No hay publicaciones.</p>';
    } else {
      target.innerHTML = posts.map((post) => {
        const own = post.source_type === "own";
        return `
          <article class="post-item">
            <header><h4>${escapeHtml(post.title || "Sin título")}</h4></header>
            <div class="post-meta">${escapeHtml(post.source || "")} · ${escapeHtml(post.category || "")} · ${escapeHtml(formatDate(post.published_at))}</div>
            <div class="post-actions">
              ${safeLinkUrl(post.url) ? `<a class="button-link" href="${escapeHtml(safeLinkUrl(post.url))}" target="_blank" rel="noopener">Abrir</a>` : ""}
              <label>Tipo
                <select id="post-category-${escapeHtml(post.id)}" data-category-select>
                  ${["news", "agenda", "alerts", "services", "culture", "sports", "commerce", "politics", "social"].map((category) =>
                    `<option value="${category}"${post.category === category ? " selected" : ""}>${({news:"Noticias", agenda:"Agenda", alerts:"Avisos", services:"Servicios", culture:"Cultura", sports:"Deportes", commerce:"Comercio", politics:"Política", social:"Redes"})[category]}</option>`
                  ).join("")}
                </select>
              </label>
              <button type="button" data-action="reclassify" data-post-id="${escapeHtml(post.id)}">Guardar tipo</button>
              ${own
                ? `<button type="button" data-edit-id="${escapeHtml(post.id)}">Editar</button>
                   <button class="danger" type="button" data-action="delete-own" data-post-id="${escapeHtml(post.id)}">Eliminar</button>`
                : `<button type="button" data-action="hide" data-post-id="${escapeHtml(post.id)}">Ocultar</button>`
              }
            </div>
          </article>
        `;
      }).join("");
    }

    target.querySelectorAll("[data-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const select = document.getElementById("post-category-" + button.dataset.postId);
        moderate(button.dataset.action, button.dataset.postId, select?.value || "");
      });
    });
    target.querySelectorAll("[data-edit-id]").forEach((button) => {
      button.addEventListener("click", () => startEdit(button.dataset.editId));
    });

    renderHidden();
    renderSocialLinkPosts();
    renderModerationProgress();
  }

  function renderModerationProgress() {
    const labels = {
      "delete-own": "Eliminando…",
      "hide": "Ocultando…",
      "unhide": "Restaurando…",
      "reclassify": "Guardando…",
    };
    document.querySelectorAll("[data-post-id], [data-unhide-id], [data-edit-id], [data-social-link-edit-id]").forEach((button) => {
      const postId = button.dataset.postId || button.dataset.unhideId || button.dataset.editId || button.dataset.socialLinkEditId;
      const action = button.dataset.action || (button.dataset.unhideId ? "unhide" : "");
      const pendingAction = pendingModerations.get(postId);
      if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
      button.disabled = Boolean(pendingAction);
      button.textContent = pendingAction && pendingAction === action
        ? labels[action] || "Procesando…"
        : button.dataset.idleLabel;
    });
  }

  function manualInstagramStatus(post) {
    const entries = (statusPayload?.socialLog?.entries || [])
      .filter((entry) => entry.post_id === post.id && entry.platform === "instagram");
    if (entries.some((entry) => entry.status === "success")) return "Instagram: publicado";
    if (entries.some((entry) => ["publishing", "verification_required"].includes(entry.status))) {
      return "Instagram: pendiente de confirmación · se comprueba la cuenta para evitar un envío duplicado";
    }
    const latest = entries.at(-1);
    if (latest?.status === "deferred" && latest.stage === "verify") return "Instagram: pendiente · comprobación temporalmente no disponible";
    if (latest?.status === "deferred" && latest.retry_requested) return "Instagram: pendiente · reintento automático cuando termine la pausa de Meta";
    if (latest?.status === "error") return "Instagram: error de envío · revisar";
    if (latest?.status === "deferred") return "Instagram: envío aplazado";
    return "";
  }

  function manualFacebookStatus(post) {
    const entries = (statusPayload?.socialLog?.entries || [])
      .filter((entry) => entry.post_id === post.id && entry.platform === "facebook");
    if (entries.some((entry) => entry.status === "success")) return "Facebook: publicado";
    if (entries.at(-1)?.status === "error") return "Facebook: error de envío · revisar el registro de redes";
    return "";
  }

  function renderSocialLinkPosts() {
    const posts = Array.isArray(statusPayload?.posts?.posts) ? statusPayload.posts.posts : [];
    const links = posts.filter((post) => post.source_type === "own" && post.original_url);
    if (!links.length) {
      socialLinkList.innerHTML = '<p class="empty">Todavía no hay enlaces de redes publicados.</p>';
      return;
    }
    socialLinkList.innerHTML = links.slice(0, 80).map((post) => `
      <article class="post-item">
        <header><h4>${escapeHtml(post.title || "Sin título")}</h4></header>
        <div class="post-meta">${escapeHtml(post.source || "")} · ${escapeHtml(post.category || "")} · ${escapeHtml(formatDate(post.published_at))}</div>
        ${manualFacebookStatus(post) ? `<p class="hint">${escapeHtml(manualFacebookStatus(post))}</p>` : ""}
        ${manualInstagramStatus(post) ? `<p class="hint">${escapeHtml(manualInstagramStatus(post))}</p>` : ""}
        <div class="post-actions">
          ${safeLinkUrl(post.url) ? `<a class="button-link" href="${escapeHtml(safeLinkUrl(post.url))}" target="_blank" rel="noopener">Abrir en la web</a>` : ""}
          ${safeLinkUrl(post.original_url) ? `<a class="button-link" href="${escapeHtml(safeLinkUrl(post.original_url))}" target="_blank" rel="noopener">Original</a>` : ""}
          <button type="button" data-social-link-edit-id="${escapeHtml(post.id)}">Editar</button>
          <button class="danger" type="button" data-action="delete-own" data-post-id="${escapeHtml(post.id)}">Eliminar</button>
        </div>
      </article>
    `).join("");
    socialLinkList.querySelectorAll("[data-social-link-edit-id]").forEach((button) => {
      button.addEventListener("click", () => startSocialLinkEdit(button.dataset.socialLinkEditId));
    });
    socialLinkList.querySelectorAll("[data-action]").forEach((button) => {
      button.addEventListener("click", () => moderate(button.dataset.action, button.dataset.postId, "", socialLinkActionMessage));
    });
  }

  function renderHidden() {
    const target = document.getElementById("hiddenList");
    const hidden = Array.isArray(statusPayload?.moderation?.hidden_post_ids)
      ? statusPayload.moderation.hidden_post_ids
      : [];
    const archived = statusPayload?.moderation?.hidden_posts || {};

    if (!hidden.length) {
      target.innerHTML = '<p class="empty">No hay publicaciones ocultadas.</p>';
      return;
    }

    target.innerHTML = hidden.map((id) => {
      const post = archived[id] || {};
      return `
        <article class="post-item">
          <h4>${escapeHtml(post.title || id)}</h4>
          <div class="post-meta">${escapeHtml(post.source || "Publicación")} · Ocultada del feed</div>
          <div class="post-actions">
            <button type="button" data-unhide-id="${escapeHtml(id)}">Restaurar</button>
          </div>
        </article>
      `;
    }).join("");

    target.querySelectorAll("[data-unhide-id]").forEach((button) => {
      button.addEventListener("click", () => moderate("unhide", button.dataset.unhideId));
    });
  }


  const openMobility = window.SollerMobility?.(api);

  function openModule(viewId) {
    document.querySelectorAll(".nav-button").forEach((item) => {
      item.classList.toggle("active", item.dataset.view === viewId);
    });
    document.querySelectorAll(".module").forEach((item) => {
      item.classList.toggle("active", item.id === viewId);
    });
    if (viewId === "mobility") openMobility?.();
    if (viewId === "moderation" && moderationPostsNeedRefresh) renderPosts();
  }

  function resetEditMode(resetForm = false) {
    editPostId = "";
    publishHeading.textContent = "Nueva publicación";
    editModeNote.hidden = true;
    publishSubmitButton.textContent = "Publicar";
    cancelEditButton.hidden = true;
    facebookInput.disabled = false;
    instagramInput.disabled = false;

    if (resetForm) {
      publishForm.reset();
      previewTitle.textContent = "Título de la publicación";
      previewBody.textContent = "El texto aparecerá aquí.";
    }
    setMessage(publishMessage, "");
  }

  function startEdit(postId) {
    if (publishSubmitButton.disabled) {
      setMessage(moderationMessage, "Espera a que termine el guardado de la publicación en curso.");
      return;
    }
    const posts = Array.isArray(statusPayload?.posts?.posts) ? statusPayload.posts.posts : [];
    const post = posts.find((item) => item.id === postId && item.source_type === "own");
    if (!post) {
      setMessage(moderationMessage, "No se ha podido cargar esta publicación propia.", "error");
      return;
    }

    if (post.original_url) {
      startSocialLinkEdit(postId);
      return;
    }
    editPostId = postId;
    publishForm.elements.title.value = post.title || "";
    publishForm.elements.body.value = post.summary || "";
    publishForm.elements.category.value = post.category || "news";
    publishForm.elements.language.value = post.language || "ca";
    publishForm.elements.show_in_now.checked = post.show_in_now !== false;
    const mediaUrl = String(post.media_url || "");
    publishForm.elements.image_url.value = mediaUrl.includes("/assets/generated/") ? "" : mediaUrl;
    facebookInput.checked = false;
    instagramInput.checked = false;
    facebookInput.disabled = true;
    instagramInput.disabled = true;

    publishHeading.textContent = "Editar publicación";
    editModeNote.hidden = false;
    publishSubmitButton.textContent = "Guardar cambios";
    cancelEditButton.hidden = false;
    previewTitle.textContent = post.title || "Título de la publicación";
    previewBody.textContent = post.summary || "El texto aparecerá aquí.";
    setMessage(publishMessage, "");
    openModule("publish");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetSocialLinkEditMode(resetForm = false) {
    socialLinkEditPostId = "";
    socialLinkHeading.textContent = "Enlace de una red social";
    socialLinkEditNote.hidden = true;
    socialLinkSubmitButton.textContent = "Publicar propuesta revisada";
    cancelSocialLinkEditButton.hidden = true;
    socialLinkForm.elements.facebook.disabled = false;
    socialLinkForm.elements.instagram.disabled = false;
    if (resetForm) socialLinkForm.reset();
    updateSocialPosterFields();
    window.SOLLER_ARA_EDITORIAL_GUIDE?.refresh();
    setMessage(socialLinkMessage, "");
  }

  // Hand off a review candidate as a draft only; never submit it or replace an edit.
  window.SOLLER_ARA_WATCH_DRAFT = (source, original) => {
    const url = new URL(original);
    if (url.protocol !== "https:" || !["www.instagram.com", "www.facebook.com"].includes(url.hostname) || url.username || url.password || url.port) throw new Error("Enlace original no válido.");
    return prepareReviewedLink(source,url.href);
  };

  window.SOLLER_ARA_SOURCE_DRAFT = (source, category) => {
    if(!prepareReviewedLink(source,""))return false;
    socialLinkHeading.textContent="Enlace de una fuente";
    socialLinkForm.elements.category.value=category==="news"?"news":"agenda";
    setMessage(socialLinkMessage,"Pega el enlace concreto de la noticia o actividad de esta fuente y revísalo antes de publicar.");
    return true;
  };

  function prepareReviewedLink(source, original) {
    if (socialLinkSubmitButton.disabled || socialLinkEditPostId) throw new Error("Termina o cancela la edición en «Enlaces de redes» antes de preparar otro enlace.");
    const dirty = Array.from(socialLinkForm.elements).some(el => {
      if (el.tagName === "SELECT") return el.value !== (Array.from(el.options).find(o => o.defaultSelected) || el.options[0]).value;
      if (["checkbox", "radio"].includes(el.type)) return el.checked !== el.defaultChecked;
      return ["INPUT", "TEXTAREA"].includes(el.tagName) && el.value !== el.defaultValue;
    });
    if (dirty && !window.confirm("Ya hay un borrador en «Enlaces de redes». ¿Sustituirlo por este enlace?")) return false;
    resetSocialLinkEditMode(true);
    socialLinkForm.elements.source_name.value = String(source || "").slice(0, 120);
    socialLinkForm.elements.original_url.value = original;
    socialLinkForm.elements.facebook.checked = socialLinkForm.elements.instagram.checked = false;
    openModule("social-links");
    setMessage(socialLinkMessage, "Enlace preparado. Revisa el formulario y elige los destinos antes de publicar.");
    socialLinkForm.elements.original_url.focus();
    return true;
  }

  function updateSocialPosterFields() {
    const isPoster = socialLinkForm.elements.content_type.value === "event_poster";
    const fields = socialLinkForm.querySelector(".social-poster-fields");
    fields.hidden = !isPoster;
    socialLinkForm.elements.image_url.required = isPoster;
    socialLinkForm.elements.image_authorized.required = isPoster;
  }

  function startSocialLinkEdit(postId) {
    if (socialLinkSubmitButton.disabled) {
      setMessage(socialLinkActionMessage, "Espera a que termine el guardado del enlace en curso.");
      return;
    }
    const posts = Array.isArray(statusPayload?.posts?.posts) ? statusPayload.posts.posts : [];
    const post = posts.find((item) => item.id === postId && item.source_type === "own" && item.original_url);
    if (!post) {
      setMessage(socialLinkMessage, "No se ha podido cargar este enlace de redes.", "error");
      return;
    }
    socialLinkEditPostId = postId;
    socialLinkForm.elements.source_name.value = post.source || "";
    socialLinkForm.elements.original_url.value = post.original_url || "";
    socialLinkForm.elements.title.value = post.title || "";
    socialLinkForm.elements.body.value = post.summary || "";
    socialLinkForm.elements.category.value = post.category || "politics";
    socialLinkForm.elements.language.value = post.language || "ca";
    socialLinkForm.elements.show_in_now.checked = post.show_in_now !== false;
    socialLinkForm.elements.content_type.value = post.content_type === "event_poster" ? "event_poster" : "social_link";
    const mediaUrl = String(post.media_url || "");
    socialLinkForm.elements.image_url.value = post.content_type !== "event_poster" && mediaUrl.includes("/assets/generated/") ? "" : mediaUrl;
    socialLinkForm.elements.image_authorized.checked = Boolean(post.image_allowed);
    socialLinkForm.elements.facebook.checked = false;
    socialLinkForm.elements.facebook.disabled = true;
    socialLinkForm.elements.instagram.checked = false;
    socialLinkForm.elements.instagram.disabled = true;
    updateSocialPosterFields();
    socialLinkHeading.textContent = "Editar enlace de redes";
    socialLinkEditNote.hidden = false;
    socialLinkSubmitButton.textContent = "Guardar cambios";
    cancelSocialLinkEditButton.hidden = false;
    window.SOLLER_ARA_EDITORIAL_GUIDE?.refresh();
    setMessage(socialLinkMessage, "");
    openModule("social-links");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function ownPostMatches(post, expected) {
    return Boolean(post && post.source_type === "own" &&
      post.title === expected.title && post.summary === expected.body &&
      post.category === expected.category && post.language === expected.language &&
      (post.show_in_now !== false) === Boolean(expected.show_in_now) &&
      (post.original_url || "") === (expected.original_url || "") &&
      post.source === (expected.original_url ? expected.source_name || "Publicació de xarxa" : "Sóller Ara") &&
      (!expected.image_url || post.media_url === expected.image_url) &&
      (!expected.content_type || post.content_type === expected.content_type));
  }

  function restorePendingSocialLinks() {
    try {
      return new Map(JSON.parse(sessionStorage.getItem(SOCIAL_LINKS_KEY) || "[]"));
    } catch (_) {
      return new Map();
    }
  }

  function updatePendingSocialLinks() {
    try {
      sessionStorage.setItem(SOCIAL_LINKS_KEY, JSON.stringify([...pendingSocialLinks]));
    } catch (_) {
      // The current page can still track accepted links if storage is unavailable.
    }
    renderPendingSocialLinks();
  }

  function renderPendingSocialLinks() {
    socialLinkPendingList.hidden = pendingSocialLinks.size === 0;
    socialLinkPendingList.innerHTML = [...pendingSocialLinks].map(([key, entry]) => {
      const needsReview = socialLinkNeedsReview(entry);
      const status = entry.accepted && !needsReview
        ? "En cola o guardándose"
        : "Sin confirmar · consulta la lista antes de reenviar";
      return `<li><strong>${escapeHtml(entry.payload.title || entry.payload.original_url)}</strong>
        <span class="hint"> · ${status}</span>
        ${needsReview ? `<button class="button-secondary" type="button" data-stop-tracking="${escapeHtml(key)}">Dejar de seguir</button>` : ""}</li>`;
    }).join("");
  }

  function socialLinkNeedsReview(entry) {
    return Date.now() - entry.sentAt >= SOCIAL_LINK_CHECK_WINDOW;
  }

  function reconcilePendingSocialLinks(posts) {
    let saved = 0;
    for (const [key, entry] of pendingSocialLinks) {
      if (posts.some(post => !entry.previousIds.includes(post.id) && ownPostMatches(post, entry.payload))) {
        pendingSocialLinks.delete(key);
        saved++;
      }
    }
    if (saved) updatePendingSocialLinks();
    return saved;
  }

  function scheduleSocialLinkCheck() {
    if (socialLinkPoll !== null || ![...pendingSocialLinks.values()].some(entry => !socialLinkNeedsReview(entry))) return;
    socialLinkPoll = setTimeout(async () => {
      try {
        const { posts, moderation } = await readRepositoryState();
        if (reconcilePendingSocialLinks(posts.posts)) {
          statusPayload = { ...statusPayload, posts, moderation };
          moderationPostsNeedRefresh = true;
          window.SOLLER_ARA_EDITORIAL_GUIDE?.setPosts?.(posts.posts);
          renderSocialLinkPosts();
          renderModerationProgress();
        }
      } catch (_) {
        // A temporary read error proves neither success nor failure.
      } finally {
        socialLinkPoll = null;
        renderPendingSocialLinks();
        if (!adminView.hidden) scheduleSocialLinkCheck();
      }
    }, SOCIAL_LINK_POLL_INTERVAL);
  }

  async function waitForOwnPublication(expected, previousIds, messageElement) {
    for (let attempt = 1; attempt <= 120; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      try {
        const publicState = await readRepositoryState();
        const post = (publicState.posts?.posts || []).find((item) =>
          !previousIds.has(item.id) && ownPostMatches(item, expected));
        if (post) {
          statusPayload = { ...statusPayload, posts: publicState.posts, moderation: publicState.moderation };
          renderPosts();
          return true;
        }
      } catch (_) {
        // Un fallo temporal de lectura no significa que haya fallado el guardado.
      }
      setMessage(messageElement, "Publicación enviada. Esperando a que termine el guardado… " + attempt + "/120. No vuelvas a enviarla.");
    }
    return false;
  }

  async function waitForOwnEdit(postId, expected, messageElement = publishMessage) {
    for (let attempt = 1; attempt <= 120; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      try {
        const publicState = await readRepositoryState();
        const post = publicState.posts.posts.find((item) => item.id === postId);
        if (ownPostMatches(post, expected)) {
          statusPayload = { ...statusPayload, posts: publicState.posts, moderation: publicState.moderation };
          renderPosts();
          return true;
        }
      } catch (_) {
        // Un fallo de lectura temporal no confirma ni invalida el guardado.
      }
      setMessage(messageElement, "Cambios enviados. Esperando a que se guarden… No vuelvas a enviarlos.");
    }
    return false;
  }

  async function runSystemCheck() {
    systemCheckButton.disabled = true;
    systemCheckButton.textContent = "Comprobando…";
    systemCheckResult.hidden = false;
    systemCheckResult.innerHTML = "<p>Comprobando Cloudflare, GitHub y workflows…</p>";

    try {
      const result = await api("/api/check");
      const checks = Array.isArray(result.checks) ? result.checks : [];
      systemCheckResult.innerHTML = `
        <h3>Comprobación del sistema</h3>
        ${checks.map((item) => `
          <div class="status-line">
            <div>
              <strong>${escapeHtml(item.name || "Comprobación")}</strong><br />
              <small>${escapeHtml(item.detail || "")}</small>
            </div>
            <span class="${item.ok ? "ok" : "bad"}">${item.ok ? "OK" : "ERROR"}</span>
          </div>
        `).join("")}
      `;
    } catch (error) {
      systemCheckResult.innerHTML = '<p class="bad">' + escapeHtml(error.message) + '</p>';
    } finally {
      systemCheckButton.disabled = false;
      systemCheckButton.textContent = "Comprobar sistema";
    }
  }

  async function loadStatus(messageElement = moderationMessage) {
    const buttonText = refreshButton.textContent;
    refreshButton.disabled = true;
    refreshButton.textContent = "Actualizando…";
    try {
      const data = await api("/api/status");
      statusPayload = await mergePublicState(data);
      reconcilePendingSocialLinks(statusPayload.posts.posts);
      renderMetrics(statusPayload);
      renderSources(statusPayload);
      renderSocial(statusPayload);
      renderPosts();
      return true;
    } catch (error) {
      document.getElementById("connectionState").textContent = "Error";
      document.getElementById("connectionState").className = "status-pill bad";
      setMessage(messageElement, error.message, "error");
      return false;
    } finally {
      refreshButton.disabled = false;
      refreshButton.textContent = buttonText;
    }
  }

  function moderationApplied(data, action, postId, category = "") {
    const posts = Array.isArray(data?.posts?.posts) ? data.posts.posts : [];
    const hidden = Array.isArray(data?.moderation?.hidden_post_ids)
      ? data.moderation.hidden_post_ids
      : [];
    const targetPost = posts.find((post) => post.id === postId);
    const present = Boolean(targetPost);
    const isHidden = hidden.includes(postId);

    if (action === "hide") return isHidden && !present;
    if (action === "unhide") return !isHidden && present;
    if (action === "delete-own") return !present && !isHidden;
    if (action === "reclassify") return present && targetPost.category === category;
    return false;
  }

  async function waitForModeration(action, postId, category = "", messageElement = moderationMessage) {
    const attempts = 120;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      try {
        const publicState = await readRepositoryState();
        const data = { ...statusPayload, posts: publicState.posts, moderation: publicState.moderation };
        statusPayload = data;
        renderMetrics(data);
        renderSources(data);
        renderSocial(data);
        renderPosts();
        if (moderationApplied(data, action, postId, category)) return true;
      } catch (_) {
        // Un feed vacío de respaldo no demuestra que se haya eliminado nada.
      }
      setMessage(
        messageElement,
        "Solicitud enviada. Esperando a que se guarden los cambios… No vuelvas a enviarla."
      );
    }
    return false;
  }

  async function moderate(action, postId, category = "", messageElement = moderationMessage) {
    if (pendingModerations.has(postId)) return;
    const labels = {
      "delete-own": "eliminar definitivamente esta publicación propia",
      "hide": "ocultar esta publicación",
      "unhide": "restaurar esta publicación",
      "reclassify": "cambiar el tipo de esta publicación a " + category,
    };
    if (!confirm("¿Confirmas que quieres " + (labels[action] || "realizar esta acción") + "?")) return;

    pendingModerations.set(postId, action);
    renderModerationProgress();
    setMessage(messageElement, "Enviando solicitud…");
    try {
      await api("/api/moderate", {
        method: "POST",
        body: JSON.stringify({ action, post_id: postId, category }),
      });

      const applied = await waitForModeration(action, postId, category, messageElement);
      if (applied) {
        const doneLabels = {
          "hide": "Publicación ocultada correctamente.",
          "unhide": "Publicación restaurada correctamente.",
          "delete-own": "Publicación eliminada correctamente.",
          "reclassify": "Tipo de publicación actualizado correctamente.",
        };
        setMessage(messageElement, doneLabels[action] || "Acción completada.", "success");
      } else {
        setMessage(
          messageElement,
          "La solicitud se ha enviado y todavía no se ha confirmado. Actualiza la lista antes de volver a enviarla."
        );
      }
    } catch (error) {
      setMessage(messageElement, error.message, "error");
    } finally {
      pendingModerations.delete(postId);
      renderModerationProgress();
    }
  }

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setMessage(loginMessage, "Comprobando…");
    const password = new FormData(loginForm).get("password");

    try {
      const result = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      setToken(result.token || "");
      loginForm.reset();
      setMessage(loginMessage, "");
      showAdmin();
      await loadStatus();
    } catch (error) {
      setMessage(loginMessage, error.message, "error");
    }
  });

  logoutButton.addEventListener("click", () => {
    setToken("");
    showLogin();
  });

  refreshAdminPageButton.addEventListener("click", () => {
    refreshAdminPageButton.disabled = true;
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("refresh", String(Date.now()));
    window.location.replace(nextUrl.toString());
  });
  refreshButton.addEventListener("click", () => loadStatus());
  refreshSocialLinkListButton.addEventListener("click", async () => {
    refreshSocialLinkListButton.disabled = true;
    refreshSocialLinkListButton.textContent = "Actualizando…";
    try {
      if (await loadStatus(socialLinkActionMessage)) {
        setMessage(socialLinkActionMessage, "Lista actualizada.", "success");
      }
    }
    finally {
      refreshSocialLinkListButton.disabled = false;
      refreshSocialLinkListButton.textContent = "Actualizar lista";
    }
  });
  systemCheckButton.addEventListener("click", runSystemCheck);
  postSearch.addEventListener("input", renderPosts);

  document.querySelectorAll(".nav-button").forEach((button) => {
    button.addEventListener("click", () => openModule(button.dataset.view));
  });

  cancelEditButton.addEventListener("click", () => {
    if (publishSubmitButton.disabled) return;
    resetEditMode(true);
    openModule("moderation");
  });

  cancelSocialLinkEditButton.addEventListener("click", () => {
    if (socialLinkSubmitButton.disabled) return;
    resetSocialLinkEditMode(true);
  });

  socialLinkPendingList.addEventListener("click", (event) => {
    const key = event.target.closest("[data-stop-tracking]")?.dataset.stopTracking;
    const entry = pendingSocialLinks.get(key);
    if (!entry || !socialLinkNeedsReview(entry)) return;
    if (!confirm("El envío original aún podría completarse. ¿Dejar de seguirlo en esta pestaña? Comprueba la lista y el estado de GitHub antes de volver a publicar.")) return;
    pendingSocialLinks.delete(key);
    updatePendingSocialLinks();
  });

  async function manualLinksReady() {
    try {
      const response = await fetch(API + "/health", { cache: "no-store", mode: "cors" });
      if (!response.ok) throw new Error("No se ha podido comprobar el servidor de Administración. Vuelve a intentarlo.");
      const health = await response.json();
      return Boolean(health?.capabilities?.includes("manual_social_links"));
    } catch (_) {
      throw new Error("No se ha podido comprobar el servidor de Administración. Vuelve a intentarlo.");
    }
  }

  function readSocialLinkPayload() {
    const data = new FormData(socialLinkForm);
    return {
      source_name: String(data.get("source_name") || "").trim(),
      original_url: String(data.get("original_url") || "").trim(),
      title: String(data.get("title") || "").trim(),
      body: String(data.get("body") || "").trim(),
      category: String(data.get("category") || "politics"),
      language: String(data.get("language") || "ca"),
      content_type: String(data.get("content_type") || "social_link"),
      image_url: String(data.get("image_url") || "").trim(),
      image_authorized: data.get("image_authorized") === "on",
      show_in_now: data.get("show_in_now") === "on",
      facebook: data.get("facebook") === "on",
      instagram: data.get("instagram") === "on",
    };
  }

  async function queueSocialLink(payload) {
    const key = safeLinkUrl(payload.original_url);
    const { posts } = await readRepositoryState();
    const entry = {
      payload,
      previousIds: posts.posts.filter(post => ownPostMatches(post, payload)).map(post => post.id),
      sentAt: Date.now(),
      accepted: false,
    };
    pendingSocialLinks.set(key, entry);
    updatePendingSocialLinks();
    try {
      await api("/api/publish", {
        method: "POST",
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000),
      });
      entry.accepted = true;
    } catch (error) {
      if (error.status >= 400 && error.status < 500) {
        pendingSocialLinks.delete(key);
        throw error;
      }
      setMessage(socialLinkMessage, "No se ha podido confirmar la recepción del envío. Comprueba su estado antes de reenviar este enlace.", "error");
      return;
    } finally {
      updatePendingSocialLinks();
      scheduleSocialLinkCheck();
    }

    if (JSON.stringify(readSocialLinkPayload()) === JSON.stringify(payload)) {
      socialLinkForm.reset();
      updateSocialPosterFields();
      window.SOLLER_ARA_EDITORIAL_GUIDE?.refresh();
    }
    setMessage(socialLinkMessage, "Enlace enviado. Ya puedes preparar y enviar otro.", "success");
  }

  socialLinkForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (socialLinkSubmitButton.disabled) return;
    const payload = readSocialLinkPayload();
    if (!payload.original_url) {
      setMessage(socialLinkMessage, "Indica el enlace original de la publicación.", "error");
      return;
    }
    if (payload.instagram && (!payload.title || !payload.body)) {
      setMessage(socialLinkMessage, "Para publicar también en Instagram añade un titular y resumen propios.", "error");
      return;
    }
    if (payload.content_type === "event_poster" && (!payload.image_url || !payload.image_authorized)) {
      setMessage(socialLinkMessage, "Para publicar un cartel indica su URL directa y confirma que tienes autorización.", "error");
      return;
    }

    const editing = Boolean(socialLinkEditPostId);
    if (editing) {
      payload.post_id = socialLinkEditPostId;
      payload.facebook = false;
      payload.instagram = false;
      if (!confirm("¿Guardar los cambios de este enlace en Sóller Ara?")) return;
    } else {
      if (pendingSocialLinks.has(safeLinkUrl(payload.original_url))) {
        setMessage(socialLinkMessage, "Ya hay un envío pendiente para este enlace. Consulta su estado en la lista.", "error");
        return;
      }
      if (!confirm("¿Publicar esta propuesta revisada en Sóller Ara" +
        (payload.facebook ? ", Facebook" : "") + (payload.instagram ? " e Instagram" : "") + "?")) return;
    }

    socialLinkSubmitButton.disabled = true;
    cancelSocialLinkEditButton.disabled = true;
    setMessage(socialLinkMessage, editing ? "Enviando cambios…" : "Enviando publicación…");
    try {
      if (!await manualLinksReady()) {
        setMessage(socialLinkMessage, "El módulo está listo en la web, pero falta desplegar el Worker actualizado en Cloudflare. No se ha publicado nada.", "error");
        return;
      }
      if (editing) {
        await api("/api/edit", { method: "POST", body: JSON.stringify(payload) });
        const applied = await waitForOwnEdit(payload.post_id, payload, socialLinkMessage);
        if (!applied) {
          setMessage(socialLinkMessage, "Los cambios se han enviado y todavía no se han confirmado. Actualiza la lista antes de volver a enviarlos.");
          return;
        }
        resetSocialLinkEditMode(true);
        await loadStatus();
        setMessage(socialLinkMessage, "Enlace actualizado correctamente en Sóller Ara.", "success");
      } else {
        await queueSocialLink(payload);
      }
    } catch (error) {
      setMessage(socialLinkMessage, error.message, "error");
    } finally {
      socialLinkSubmitButton.disabled = false;
      cancelSocialLinkEditButton.disabled = false;
    }
  });

  socialLinkForm.elements.content_type.addEventListener("change", updateSocialPosterFields);

  publishForm.addEventListener("input", () => {
    const data = new FormData(publishForm);
    previewTitle.textContent = data.get("title") || "Título de la publicación";
    previewBody.textContent = data.get("body") || "El texto aparecerá aquí.";
  });

  publishForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (publishSubmitButton.disabled) return;
    const data = new FormData(publishForm);
    const payload = {
      title: String(data.get("title") || "").trim(),
      body: String(data.get("body") || "").trim(),
      category: String(data.get("category") || "news"),
      language: String(data.get("language") || "ca"),
      image_url: String(data.get("image_url") || "").trim(),
      show_in_now: data.get("show_in_now") === "on",
      facebook: data.get("facebook") === "on",
      instagram: data.get("instagram") === "on",
    };

    if (!payload.title || !payload.body) return;

    const editing = Boolean(editPostId);
    if (editing) {
      payload.post_id = editPostId;
      payload.facebook = false;
      payload.instagram = false;
      if (!confirm("¿Guardar los cambios de esta publicación en Sóller Ara?")) return;
    } else if (!confirm("¿Publicar ahora en Sóller Ara" +
      (payload.facebook ? ", Facebook" : "") +
      (payload.instagram ? " e Instagram" : "") + "?")) {
      return;
    }

    setMessage(publishMessage, editing ? "Enviando cambios…" : "Enviando publicación…");
    publishSubmitButton.disabled = true;
    cancelEditButton.disabled = true;

    try {
      if (editing) {
        await api("/api/edit", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        const applied = await waitForOwnEdit(payload.post_id, payload);
        if (!applied) {
          setMessage(publishMessage, "Los cambios se han enviado y todavía no se han confirmado. Actualiza la lista antes de volver a enviarlos.");
          return;
        }
        resetEditMode(true);
        await loadStatus();
        openModule("moderation");
        setMessage(moderationMessage, "Cambios guardados. La web se actualizará al terminar el despliegue.", "success");
      } else {
        const before = await readRepositoryState();
        const previousIds = new Set((before.posts?.posts || []).map((post) => post.id));
        await api("/api/publish", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setMessage(publishMessage, "Publicación enviada. Esperando a que termine el guardado… No vuelvas a enviarla.");
        if (!await waitForOwnPublication(payload, previousIds, publishMessage)) {
          setMessage(publishMessage, "La solicitud sigue sin confirmarse. Pulsa Actualizar para comprobarla antes de volver a enviarla.", "error");
          return;
        }
        publishForm.reset();
        previewTitle.textContent = "Título de la publicación";
        previewBody.textContent = "El texto aparecerá aquí.";
        await loadStatus();
        setMessage(publishMessage, "Publicación guardada y disponible para editar. La web y los destinos seleccionados se actualizarán al terminar el proceso.", "success");
      }
    } catch (error) {
      setMessage(publishMessage, error.message, "error");
    } finally {
      publishSubmitButton.disabled = false;
      cancelEditButton.disabled = false;
    }
  });

  if (!API) {
    setupMessage.hidden = false;
    loginForm.querySelector("button").disabled = true;
    setMessage(loginMessage, "Falta conectar el backend privado.");
    return;
  }

  if (getToken()) {
    showAdmin();
    loadStatus().catch(() => showLogin());
  } else {
    showLogin();
  }
})();
