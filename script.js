const input = document.getElementById("usernameInput");
const btn = document.getElementById("searchBtn");
const form = document.getElementById("searchForm");
const status = document.getElementById("status");
const profile = document.getElementById("profile");
const skeleton = document.getElementById("skeleton");
const historyEl = document.getElementById("history");
const clearHistoryBtn = document.getElementById("clearHistoryBtn");
const repoSort = document.getElementById("repoSort");
const reposList = document.getElementById("reposList");
const copyBtn = document.getElementById("copyBtn");
const toastEl = document.getElementById("toast");
const suggestionsEl = document.getElementById("suggestions");

const avatar = document.getElementById("avatar");
const nameEl = document.getElementById("name");
const bio = document.getElementById("bio");
const repos = document.getElementById("repos");
const followers = document.getElementById("followers");
const following = document.getElementById("following");
const login = document.getElementById("login");
const profileLink = document.getElementById("profileLink");
const meta = document.getElementById("meta");
const badge = document.getElementById("badge");

const HISTORY_KEY = "gh_finder_history_v1";
const CACHE_TTL_MS = 15 * 60_000;
const PERSIST_CACHE_KEY = "gh_finder_cache_v1";
const MAX_PERSIST_ENTRIES = 25;
const memoryCache = new Map();
let activeController = null;
let lastUserData = null;
let lastRepos = [];
let toastTimer = null;
let rateLimitUntilMs = 0;
let activeSuggestionIndex = -1;

function setStatus(message) {
  status.textContent = message || "";
  status.classList.remove("error", "info", "success");
}

function setStatusType(type) {
  status.classList.remove("error", "info", "success");
  if (type) status.classList.add(type);
}

function showToast(message, type = "info", timeoutMs = 1800) {
  if (!toastEl) return;
  if (toastTimer) clearTimeout(toastTimer);

  toastEl.textContent = message;
  toastEl.classList.remove("hidden", "info", "success", "error");
  toastEl.classList.add(type);

  toastTimer = setTimeout(() => {
    toastEl.classList.add("hidden");
  }, timeoutMs);
}

function showLoading() {
  setStatus("Fetching profile…");
  setStatusType("info");
  profile.classList.add("hidden");
  skeleton.classList.remove("hidden");
  btn.disabled = true;
}

function hideLoading() {
  skeleton.classList.add("hidden");
  btn.disabled = false;
}

function normalizeUsername(raw) {
  return (raw || "").trim().replace(/^@+/, "");
}

function formatNumber(value) {
  try {
    return new Intl.NumberFormat(undefined, { notation: "compact" }).format(value);
  } catch {
    return String(value);
  }
}

function timeFromUnixSeconds(unixSeconds) {
  const date = new Date(unixSeconds * 1000);
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function safeUrl(raw) {
  if (!raw) return null;
  try {
    const url = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    return url.toString();
  } catch {
    return null;
  }
}

function readHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readPersistCache() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PERSIST_CACHE_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writePersistCache(cacheObj) {
  try {
    localStorage.setItem(PERSIST_CACHE_KEY, JSON.stringify(cacheObj));
  } catch {
    // Ignore quota errors
  }
}

function getCachedEntry(cacheKey) {
  const now = Date.now();

  const mem = memoryCache.get(cacheKey);
  if (mem && now - mem.at < CACHE_TTL_MS) return mem;

  const store = readPersistCache();
  const entry = store[cacheKey];
  if (entry && entry.at && now - entry.at < CACHE_TTL_MS && entry.user && entry.repos) {
    memoryCache.set(cacheKey, entry);
    return entry;
  }

  return null;
}

function setCachedEntry(cacheKey, entry) {
  memoryCache.set(cacheKey, entry);

  const store = readPersistCache();
  store[cacheKey] = entry;

  // Prune old entries (keep the newest MAX_PERSIST_ENTRIES)
  const keys = Object.keys(store);
  if (keys.length > MAX_PERSIST_ENTRIES) {
    keys
      .sort((a, b) => (store[b]?.at || 0) - (store[a]?.at || 0))
      .slice(MAX_PERSIST_ENTRIES)
      .forEach((k) => {
        delete store[k];
      });
  }

  writePersistCache(store);
}

function writeHistory(items) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 10)));
}

function pushHistory(username) {
  const normalized = normalizeUsername(username);
  if (!normalized) return;
  const items = readHistory();
  const next = [normalized, ...items.filter((x) => x !== normalized)].slice(0, 8);
  writeHistory(next);
  renderHistory();
}

function renderHistory() {
  const items = readHistory();
  historyEl.innerHTML = "";
  if (items.length === 0) return;

  for (const u of items) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.textContent = `@${u}`;
    chip.addEventListener("click", () => {
      input.value = u;
      fetchGitHubProfile(u);
    });
    historyEl.appendChild(chip);
  }
}

function getLastFiveSuggestions(query) {
  const q = normalizeUsername(query).toLowerCase();
  const items = readHistory();
  const filtered = q
    ? items.filter((u) => u.toLowerCase().startsWith(q))
    : items;
  return filtered.slice(0, 5);
}

function hideSuggestions() {
  if (!suggestionsEl) return;
  suggestionsEl.classList.add("hidden");
  input.setAttribute("aria-expanded", "false");
  activeSuggestionIndex = -1;
}

function showSuggestions(list) {
  if (!suggestionsEl) return;
  suggestionsEl.innerHTML = "";
  activeSuggestionIndex = -1;

  if (!list || list.length === 0) {
    hideSuggestions();
    return;
  }

  for (let i = 0; i < list.length; i++) {
    const u = list[i];
    const btnEl = document.createElement("button");
    btnEl.type = "button";
    btnEl.className = "suggestion";
    btnEl.setAttribute("role", "option");
    btnEl.dataset.username = u;
    btnEl.innerHTML = `<span>@${u}</span><span class="suggestionHint">recent</span>`;
    btnEl.addEventListener("mousedown", (e) => {
      // mousedown (not click) so it fires before input blur
      e.preventDefault();
      input.value = u;
      hideSuggestions();
      fetchGitHubProfile(u);
    });
    suggestionsEl.appendChild(btnEl);
  }

  suggestionsEl.classList.remove("hidden");
  input.setAttribute("aria-expanded", "true");
}

function refreshSuggestions() {
  const list = getLastFiveSuggestions(input.value);
  showSuggestions(list);
}

function setActiveSuggestion(index) {
  const items = suggestionsEl ? Array.from(suggestionsEl.querySelectorAll(".suggestion")) : [];
  items.forEach((el) => el.classList.remove("active"));
  if (index < 0 || index >= items.length) {
    activeSuggestionIndex = -1;
    return;
  }
  activeSuggestionIndex = index;
  items[index].classList.add("active");
}

function clearMeta() {
  meta.innerHTML = "";
}

function addTag(label, value, href = null) {
  if (!value) return;
  const tag = document.createElement("span");
  tag.className = "tag";
  if (href) {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noreferrer";
    a.textContent = `${label}: ${value}`;
    tag.appendChild(a);
  } else {
    tag.textContent = `${label}: ${value}`;
  }
  meta.appendChild(tag);
}

function languageColor(lang) {
  const map = {
    JavaScript: "#f1e05a",
    TypeScript: "#3178c6",
    Python: "#3572A5",
    Go: "#00ADD8",
    Rust: "#dea584",
    Java: "#b07219",
    HTML: "#e34c26",
    CSS: "#563d7c",
    C: "#555555",
    "C++": "#f34b7d",
    CSharp: "#178600",
    PHP: "#4F5D95",
  };
  return map[lang] || "rgba(148,163,184,0.75)";
}

function renderRepos(items) {
  reposList.innerHTML = "";
  if (!items || items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "repo";
    empty.textContent = "No public repositories to show.";
    reposList.appendChild(empty);
    return;
  }

  for (const r of items) {
    const card = document.createElement("div");
    card.className = "repo";

    const top = document.createElement("div");
    top.className = "repoTop";

    const a = document.createElement("a");
    a.className = "repoName";
    a.href = r.html_url;
    a.target = "_blank";
    a.rel = "noreferrer";
    a.textContent = r.name;

    const right = document.createElement("div");
    right.className = "metric";
    right.textContent = `★ ${formatNumber(r.stargazers_count || 0)}`;

    top.appendChild(a);
    top.appendChild(right);
    card.appendChild(top);

    if (r.description) {
      const desc = document.createElement("p");
      desc.className = "repoDesc";
      desc.textContent = r.description;
      card.appendChild(desc);
    }

    const metaRow = document.createElement("div");
    metaRow.className = "repoMeta";

    if (r.language) {
      const lang = document.createElement("span");
      lang.className = "metric";
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.style.background = languageColor(r.language);
      lang.appendChild(dot);
      lang.appendChild(document.createTextNode(r.language));
      metaRow.appendChild(lang);
    }

    const forks = document.createElement("span");
    forks.className = "metric";
    forks.textContent = `⑂ ${formatNumber(r.forks_count || 0)}`;
    metaRow.appendChild(forks);

    const updated = document.createElement("span");
    updated.className = "metric";
    const d = new Date(r.updated_at);
    updated.textContent = `Updated ${d.toLocaleDateString()}`;
    metaRow.appendChild(updated);

    card.appendChild(metaRow);
    reposList.appendChild(card);
  }
}

function sortRepos(items, mode) {
  const copy = [...items];
  if (mode === "stars") copy.sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0));
  else if (mode === "forks") copy.sort((a, b) => (b.forks_count || 0) - (a.forks_count || 0));
  else copy.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  return copy;
}

async function fetchJson(url, controller) {
  const res = await fetch(url, {
    signal: controller.signal,
    headers: {
      Accept: "application/vnd.github+json",
    },
  });

  let apiErrorMessage = "";
  if (!res.ok) {
    try {
      // GitHub often returns JSON like { message, documentation_url }
      const data = await res.clone().json();
      if (data && typeof data.message === "string") apiErrorMessage = data.message;
    } catch {
      // ignore non-JSON bodies
    }
  }

  if (!res.ok) {
    const remaining = res.headers.get("x-ratelimit-remaining");
    const reset = res.headers.get("x-ratelimit-reset");
    if (res.status === 403 && remaining === "0" && reset) {
      rateLimitUntilMs = Number(reset) * 1000;
      throw new Error(`Rate limit hit. Try again after ${timeFromUnixSeconds(Number(reset))}.`);
    }
    if (res.status === 403 && /rate limit exceeded/i.test(apiErrorMessage)) {
      throw new Error(
        "GitHub API rate limit exceeded for your IP. Wait a bit or use an authenticated request (personal access token) to get higher limits."
      );
    }
    if (res.status === 404) throw new Error("User not found");
    if (apiErrorMessage) throw new Error(`${apiErrorMessage} (HTTP ${res.status})`);
    throw new Error(`GitHub error (HTTP ${res.status})`);
  }
  return res.json();
}

async function fetchGitHubProfile(usernameRaw) {
  const username = normalizeUsername(usernameRaw);
  if (!username) {
    setStatus("");
    setStatusType(null);
    showToast("Type a username like @octocat", "info");
    return;
  }

  if (rateLimitUntilMs && Date.now() < rateLimitUntilMs) {
    const seconds = Math.max(1, Math.ceil((rateLimitUntilMs - Date.now()) / 1000));
    showToast(`Rate limited. Wait ${seconds}s and try again.`, "error", 2400);
    return;
  }

  if (activeController) activeController.abort();
  activeController = new AbortController();

  showLoading();
  clearMeta();
  setStatus("Fetching profile…");
  setStatusType("info");

  const cacheKey = username.toLowerCase();
  const cached = getCachedEntry(cacheKey);
  if (cached) {
    lastUserData = cached.user;
    lastRepos = cached.repos;
    renderUser(lastUserData);
    renderRepos(sortRepos(lastRepos, repoSort.value));
    hideLoading();
    setStatus("");
    setStatusType(null);
    profile.classList.remove("hidden");
    pushHistory(username);
    showToast("Loaded from cache", "success", 1100);
    return;
  }

  try {
    const userUrl = `https://api.github.com/users/${encodeURIComponent(username)}`;
    const reposUrl = `https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=6&sort=updated`;

    const [user, reposData] = await Promise.all([
      fetchJson(userUrl, activeController),
      fetchJson(reposUrl, activeController),
    ]);

    lastUserData = user;
    lastRepos = Array.isArray(reposData) ? reposData : [];
    setCachedEntry(cacheKey, { at: Date.now(), user, repos: lastRepos });

    renderUser(user);
    renderRepos(sortRepos(lastRepos, repoSort.value));
    setStatus("");
    setStatusType(null);
    profile.classList.remove("hidden");
    pushHistory(username);
    showToast("Profile loaded", "success", 1100);
  } catch (error) {
    if (error?.name === "AbortError") return;
    // Errors are shown via toast only (keeps UI clean)
    setStatus("");
    setStatusType(null);

    const rawMessage = (error && typeof error.message === "string") ? error.message : "";
    const isGenericFetchFailure = error instanceof TypeError && /failed to fetch/i.test(rawMessage);
    if (isGenericFetchFailure) {
      showToast(
        "Request blocked by the browser (TLS certificate not trusted). If you're behind a proxy/VPN or antivirus HTTPS scanning, trust/install its root certificate or try another network.",
        "error",
        4200
      );
    } else {
      showToast(rawMessage || "Something went wrong", "error", 2600);
    }
    profile.classList.add("hidden");
  } finally {
    hideLoading();
  }
}

input.addEventListener("input", () => {
  // As soon as the user starts typing, clear any inline message.
  if (status.textContent) {
    setStatus("");
    setStatusType(null);
  }

  refreshSuggestions();
});

input.addEventListener("focus", () => {
  refreshSuggestions();
});

input.addEventListener("blur", () => {
  // Allow mousedown on suggestion to run first
  setTimeout(() => hideSuggestions(), 120);
});

input.addEventListener("keydown", (e) => {
  if (!suggestionsEl || suggestionsEl.classList.contains("hidden")) return;
  const items = Array.from(suggestionsEl.querySelectorAll(".suggestion"));
  if (items.length === 0) return;

  if (e.key === "ArrowDown") {
    e.preventDefault();
    const next = Math.min(items.length - 1, activeSuggestionIndex + 1);
    setActiveSuggestion(next);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    const next = Math.max(0, activeSuggestionIndex - 1);
    setActiveSuggestion(next);
  } else if (e.key === "Enter" && activeSuggestionIndex >= 0) {
    e.preventDefault();
    const u = items[activeSuggestionIndex].dataset.username;
    if (u) {
      input.value = u;
      hideSuggestions();
      fetchGitHubProfile(u);
    }
  } else if (e.key === "Escape") {
    hideSuggestions();
  }
});

function renderUser(data) {
  avatar.src = data.avatar_url;
  avatar.alt = `${data.login} avatar`;
  nameEl.textContent = data.name || data.login;
  bio.textContent = data.bio || "No bio available";
  repos.textContent = formatNumber(data.public_repos);
  followers.textContent = formatNumber(data.followers);
  following.textContent = formatNumber(data.following);

  const url = data.html_url;
  login.textContent = `@${data.login}`;
  login.href = url;
  profileLink.href = url;

  // Badge: simple heuristics
  const badgeText = data.type === "Organization" ? "Org" : data.site_admin ? "Admin" : "User";
  badge.textContent = badgeText;
  badge.classList.remove("hidden");

  clearMeta();
  addTag("Location", data.location);
  addTag("Company", data.company);
  if (data.twitter_username) addTag("Twitter", `@${data.twitter_username}`, `https://twitter.com/${data.twitter_username}`);
  const blogUrl = safeUrl(data.blog);
  if (blogUrl) addTag("Website", new URL(blogUrl).hostname, blogUrl);
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  fetchGitHubProfile(input.value);
});

repoSort.addEventListener("change", () => {
  if (!lastRepos) return;
  renderRepos(sortRepos(lastRepos, repoSort.value));
});

copyBtn.addEventListener("click", async () => {
  if (!lastUserData?.html_url) return;
  try {
    await navigator.clipboard.writeText(lastUserData.html_url);
    showToast("Copied profile link", "success");
  } catch {
    showToast("Copy failed (clipboard not available)", "error", 2400);
  }
});

clearHistoryBtn.addEventListener("click", () => {
  writeHistory([]);
  renderHistory();
  showToast("History cleared", "info");
});

renderHistory();
