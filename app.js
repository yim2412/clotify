/* 화면: 목록(#/) · 상세(#/item/id) · 부팅 정리 묶음(#/group/g) · 연결과 설정(#/settings) */
(function () {
  const L = self.ClotifyLib;
  const DB = self.ClotifyDB;
  const CFG = self.CLOTIFY_CONFIG;
  const view = document.getElementById("view");
  const heading = document.getElementById("heading");
  const backBtn = document.getElementById("back");
  const banner = document.getElementById("banner");
  const state = { filter: "", installPrompt: null, swReg: null };

  // 받은 내용은 절대 innerHTML 로 넣지 않는다 — 글자로만.
  function h(tag, attrs) {
    const el = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v === false || v == null) return;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    });
    for (let i = 2; i < arguments.length; i++) {
      [].concat(arguments[i]).forEach((c) => {
        if (c == null || c === false) return;
        el.append(c instanceof Node ? c : String(c));
      });
    }
    return el;
  }

  function setView(title, nodes, showBack) {
    heading.textContent = title;
    backBtn.hidden = !showBack;
    view.replaceChildren(...[].concat(nodes));
    window.scrollTo(0, 0);
  }

  function chips(list, cls) {
    return h("div", { class: "chips" }, list.map((x) => h("span", { class: "chip " + (cls || "") }, x)));
  }

  // ── 목록 ────────────────────────────────────────────────────
  async function renderList() {
    const items = await DB.all();
    const projects = L.projectsOf(items);
    if (state.filter && projects.indexOf(state.filter) < 0) state.filter = "";
    const shown = items.filter((x) => !state.filter || x.project === state.filter);
    const sub = await currentSubscription();
    const nodes = [];

    if (state.installPrompt) nodes.push(installCard());
    if (!sub) {
      nodes.push(h("section", { class: "card guide" },
        h("h2", {}, "아직 PC 와 연결되지 않았습니다"),
        h("p", {}, "연결과 설정에서 알림을 켜고, 나온 연결 코드를 PC 에 한 번 등록하면 작업 알림이 옵니다."),
        h("button", { class: "primary", onclick: () => go("#/settings") }, "연결하러 가기")));
    }
    if (projects.length > 1) {
      nodes.push(h("nav", { class: "filters" },
        [h("button", { class: "filter" + (state.filter ? "" : " on"), onclick: () => { state.filter = ""; renderList(); } }, "전체")]
          .concat(projects.map((p) => h("button", {
            class: "filter" + (state.filter === p ? " on" : ""),
            onclick: () => { state.filter = p; renderList(); },
          }, p)))));
    }
    const unread = shown.filter((x) => !x.read).length;
    if (unread) {
      nodes.push(h("div", { class: "row-end" },
        h("button", { class: "link", onclick: async () => { await DB.markAllRead(); renderList(); } },
          "모두 읽음 (" + unread + ")")));
    }
    if (!shown.length && sub) {
      nodes.push(h("p", { class: "empty" }, "아직 받은 알림이 없습니다. PC 에서 결과가 있는 작업이 끝나면 여기에 쌓입니다."));
    }
    // 부팅 정리는 알림처럼 묶음 하나를 카드 하나로. 프로젝트로 거르면 그 프로젝트 몫만 보인다.
    const doneGroups = {};
    shown.forEach((x) => {
      if (x.kind !== "digest" || !x.group || state.filter) return nodes.push(itemCard(x));
      if (doneGroups[x.group]) return;
      doneGroups[x.group] = true;
      nodes.push(groupCard(shown.filter((y) => y.kind === "digest" && y.group === x.group)));
    });
    setView("Clotify", nodes, false);
  }

  function groupCard(xs) {
    xs = xs.slice().sort((a, b) => a.index - b.index);
    const total = xs.reduce((s, x) => s + (x.count || 0), 0);
    const unread = xs.some((x) => !x.read);
    return h("a", { class: "card item kind-digest" + (unread ? " unread" : ""), href: "#/group/" + encodeURIComponent(xs[0].group) },
      h("div", { class: "meta" },
        h("span", { class: "badge" }, "PC 작업 정리"),
        h("span", { class: "project" }, "프로젝트 " + xs.length + "개"),
        h("time", {}, L.formatTime(xs[0].end))),
      h("div", { class: "title" }, xs.map((x) => x.project + " " + (x.count || 0) + "건").join(" · ")),
      total ? h("div", { class: "sub" }, "작업 " + total + "건") : null);
  }

  function itemCard(x) {
    const target = x.kind === "digest" && x.group ? "#/group/" + encodeURIComponent(x.group)
      : "#/item/" + encodeURIComponent(x.id);
    const line = L.resultLine(x);
    return h("a", { class: "card item" + (x.read ? "" : " unread") + " kind-" + x.kind + (x.unfinished ? " unfinished" : ""), href: target },
      h("div", { class: "meta" },
        h("span", { class: "badge" }, L.kindLabel(x)),
        h("span", { class: "project" }, x.project),
        h("time", {}, L.formatTime(x.end))),
      h("div", { class: "title" }, x.title),
      x.summary[0] ? h("div", { class: "sub" }, x.summary[0]) : null,
      line ? h("div", { class: "results" }, line) : null);
  }

  // ── 상세 ────────────────────────────────────────────────────
  function detailBody(x) {
    const nodes = [
      h("div", { class: "meta" + (x.unfinished ? " unfinished" : "") },
        h("span", { class: "badge" }, L.kindLabel(x)),
        h("span", { class: "project" }, x.project)),
      h("h2", { class: "detail-title" }, x.title),
      h("p", { class: "when" }, L.formatTime(x.start) + " ~ " + L.formatTime(x.end) +
        (x.end > x.start ? " · " + L.formatDuration(x.end - x.start) : "") +
        (x.kind === "digest" && x.count ? " · 작업 " + x.count + "건" : "")),
    ];
    if (x.unfinished) nodes.push(h("p", { class: "warn" }, "PC 를 끄거나 강제로 닫혀서 세션이 끝나지 않은 채 멈췄습니다."));
    if (x.summary.length) nodes.push(h("h3", {}, "요약"), h("ul", { class: "summary" }, x.summary.map((s) => h("li", {}, s))));
    if (x.results.length) nodes.push(h("h3", {}, "결과"), chips(x.results, "result"));
    if (x.prompt) nodes.push(h("h3", {}, x.kind === "session" ? "세션" : "요청"), h("p", { class: "prompt" }, x.prompt));
    if (x.files.length) {
      nodes.push(h("h3", {}, "바꾼 파일 " + (x.files.length + x.filesMore) + "개"),
        h("ul", { class: "files" }, x.files.map((f) => h("li", {}, f)),
          x.filesMore ? h("li", { class: "more" }, "외 " + x.filesMore + "개") : null));
    }
    return nodes;
  }

  async function renderItem(id) {
    const x = await DB.get(id);
    if (!x) return setView("없는 항목", [h("p", { class: "empty" }, "이 항목을 찾을 수 없습니다. 기록을 지웠을 수 있습니다.")], true);
    await DB.markRead(id);
    setView(L.kindLabel(x), h("article", { class: "card detail" }, detailBody(x)), true);
  }

  async function renderGroup(group) {
    const xs = (await DB.byGroup(group)).sort((a, b) => a.index - b.index);
    if (!xs.length) return setView("없는 정리", [h("p", { class: "empty" }, "이 정리를 찾을 수 없습니다.")], true);
    await Promise.all(xs.map((x) => DB.markRead(x.id)));
    const total = xs.reduce((s, x) => s + (x.count || 0), 0);
    const head = h("p", { class: "when" }, L.formatTime(xs[0].start) + " ~ " + L.formatTime(xs[0].end) +
      " · 프로젝트 " + xs.length + "개" + (total ? " · 작업 " + total + "건" : ""));
    setView("PC 작업 정리", [head].concat(xs.map((x) => h("article", { class: "card detail" }, detailBody(x)))), true);
  }

  // ── 연결과 설정 ─────────────────────────────────────────────
  function supported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }

  async function currentSubscription() {
    if (!supported() || !state.swReg) return null;
    try { return await state.swReg.pushManager.getSubscription(); } catch (e) { return null; }
  }

  async function subscribe(fresh) {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return renderSettings("알림 권한이 없어 연결할 수 없습니다. 아래 안내대로 권한을 켜 주세요.");
    const reg = await navigator.serviceWorker.ready;
    if (fresh) {
      const old = await reg.pushManager.getSubscription();
      if (old) await old.unsubscribe();
    }
    try {
      await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: L.urlB64ToBytes(CFG.vapidPublicKey) });
    } catch (e) {
      return renderSettings("연결을 만들지 못했습니다: " + (e && e.message ? e.message : e));
    }
    await DB.setMeta("relink", null);
    renderSettings(fresh ? "새 연결 코드를 만들었습니다. PC 에 다시 등록해 주세요." : "연결 코드를 만들었습니다. PC 에 등록해 주세요.");
  }

  async function copy(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.getElementById("code"); ta.select(); document.execCommand("copy");
    }
    btn.textContent = "복사됨"; setTimeout(() => { btn.textContent = "복사"; }, 1500);
  }

  function twoTap(label, confirmLabel, action) {
    const btn = h("button", { class: "danger" }, label);
    let armed = false;
    btn.addEventListener("click", async () => {
      if (!armed) { armed = true; btn.textContent = confirmLabel; setTimeout(() => { armed = false; btn.textContent = label; }, 3000); return; }
      await action();
    });
    return btn;
  }

  function installCard() {
    return h("section", { class: "card guide" },
      h("h2", {}, "홈 화면에 설치"),
      h("p", {}, "앱으로 설치하면 주소창 없이 열리고, 알림을 누르면 바로 이 앱이 열립니다."),
      h("button", { class: "primary", onclick: async () => {
        const p = state.installPrompt; state.installPrompt = null;
        if (p) { p.prompt(); await p.userChoice; }
        route();
      } }, "설치"));
  }

  async function renderSettings(message) {
    const nodes = [];
    if (message) nodes.push(h("p", { class: "notice" }, message));
    if (!supported()) {
      nodes.push(h("section", { class: "card" }, h("h2", {}, "알림을 쓸 수 없는 브라우저"),
        h("p", {}, "안드로이드 크롬에서 열어 주세요.")));
      return setView("연결과 설정", nodes, true);
    }
    if (state.installPrompt) nodes.push(installCard());
    const sub = await currentSubscription();
    const perm = Notification.permission;
    const connect = h("section", { class: "card" }, h("h2", {}, "PC 와 연결"));
    if (perm === "denied") {
      connect.append(h("p", { class: "warn" }, "알림이 차단돼 있습니다. 휴대폰 설정 → 앱 → Clotify(또는 크롬) → 알림에서 허용한 뒤 다시 열어 주세요."));
    } else if (!sub) {
      connect.append(
        h("p", {}, "알림을 켜면 이 휴대폰 전용 연결 코드가 나옵니다. 그 코드를 PC 에 한 번 등록하면 끝입니다."),
        h("button", { class: "primary", onclick: () => subscribe(false) }, "알림 켜고 연결 코드 만들기"));
    } else {
      const code = L.subscriptionCode(sub.toJSON());
      const copyBtn = h("button", { onclick: () => copy(code, copyBtn) }, "복사");
      connect.append(
        h("p", {}, "이 코드를 PC 로 옮겨(카카오톡 나와의 채팅 등) PC 에서 아래 명령을 실행하세요."),
        h("textarea", { id: "code", readonly: true, rows: 4 }, code),
        h("div", { class: "buttons" }, copyBtn,
          navigator.share ? h("button", { onclick: () => navigator.share({ title: "Clotify 연결 코드", text: code }).catch(() => {}) }, "공유") : null),
        h("pre", { class: "cmd" }, ".venv\\Scripts\\python.exe -m notifier subscribe <코드>"),
        h("p", { class: "hint" }, "등록한 뒤 PC 에서 `python -m notifier test` 를 실행하면 시험 알림이 옵니다."),
        twoTap("연결 다시 만들기", "한 번 더 누르면 새 코드 (PC 에 다시 등록 필요)", () => subscribe(true)));
    }
    nodes.push(connect);

    nodes.push(h("section", { class: "card" },
      h("h2", {}, "알림이 늦게 오면"),
      h("p", {}, "휴대폰 설정 → 앱 → Clotify(설치 전이면 크롬) → 배터리 → '제한 없음'으로 바꿔 주세요. 절전 모드에서는 알림이 몇 분씩 늦을 수 있습니다."),
      perm === "granted" ? h("button", { onclick: async () => {
        const reg = await navigator.serviceWorker.ready;
        reg.showNotification("Clotify 시험 알림", { body: "이 휴대폰에서 알림이 잘 보입니다.", icon: "icons/icon-192.png", badge: "icons/badge-96.png", tag: "local-test" });
      } }, "이 휴대폰에서 알림 띄워 보기") : null));

    const count = (await DB.all()).length;
    nodes.push(h("section", { class: "card" },
      h("h2", {}, "기록"),
      h("p", {}, "받은 알림 " + count + "개가 이 휴대폰 안에만 저장돼 있습니다. 앱 데이터를 지우면 함께 사라집니다."),
      twoTap("기록 모두 지우기", "한 번 더 누르면 지웁니다", async () => { await DB.clear(); renderSettings("기록을 지웠습니다."); })));
    nodes.push(h("p", { class: "version" }, "Clotify " + CFG.version));
    setView("연결과 설정", nodes, true);
  }

  // ── 라우팅 ──────────────────────────────────────────────────
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

  async function route() {
    const hash = location.hash || "#/";
    let m;
    try {
      if ((m = hash.match(/^#\/item\/(.+)$/))) await renderItem(decodeURIComponent(m[1]));
      else if ((m = hash.match(/^#\/group\/(.+)$/))) await renderGroup(decodeURIComponent(m[1]));
      else if (hash === "#/settings") await renderSettings();
      else await renderList();
    } catch (e) {
      setView("오류", [h("p", { class: "warn" }, "화면을 그리지 못했습니다: " + (e && e.message ? e.message : e))], true);
    }
    showRelinkBanner();
  }

  async function showRelinkBanner() {
    let relink = null;
    try { relink = await DB.getMeta("relink"); } catch (e) { relink = null; }
    banner.hidden = relink == null;
    banner.textContent = relink == null ? "" : "휴대폰 연결 코드가 바뀌었습니다. 연결과 설정에서 새 코드를 PC 에 다시 등록해 주세요.";
  }

  backBtn.addEventListener("click", () => { if (history.length > 1) history.back(); else go("#/"); });
  document.getElementById("settings").addEventListener("click", () => go("#/settings"));
  banner.addEventListener("click", () => go("#/settings"));
  window.addEventListener("hashchange", route);
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); state.installPrompt = e; route(); });

  async function start() {
    if ("serviceWorker" in navigator) {
      try {
        state.swReg = await navigator.serviceWorker.register("sw.js");
        navigator.serviceWorker.addEventListener("message", (e) => {
          const d = e.data || {};
          if (d.type === "open" && d.url) { const u = new URL(d.url); go(u.hash || "#/"); }
          else if (d.type === "new-item" && (location.hash === "" || location.hash === "#/")) renderList();
        });
      } catch (e) {
        state.swReg = null;
      }
    }
    route();
  }
  start();
})();
