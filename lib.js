/* 화면·서비스 워커·node 테스트가 같이 쓰는 순수 함수. DOM·IndexedDB 를 쓰지 않는다. */
(function (root, factory) {
  const lib = factory();
  if (typeof module === "object" && module.exports) module.exports = lib;
  else root.ClotifyLib = lib;
})(typeof self !== "undefined" ? self : this, function () {
  // PC 쪽 notifier/payload.py 의 VERSION 과 맞춘다. 더 높은 버전이 와도 아는 필드만 쓴다.
  const PAYLOAD_VERSION = 1;
  const NOTIFY_LINES = 3;   // 알림 본문에 넣는 요약 줄 수 (펼치지 않아도 보이는 만큼)
  const KIND_LABEL = { turn: "작업 완료", session: "세션 종료", digest: "PC 작업 정리" };

  function asList(v) {
    return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x) : [];
  }
  function asText(v, fallback) {
    return typeof v === "string" && v.trim() ? v.trim() : fallback;
  }
  function asNum(v) {
    return typeof v === "number" && isFinite(v) ? v : 0;
  }

  /** 푸시로 받은 본문 → 저장할 항목. 필드가 빠지거나 이상해도 항목은 만든다. */
  function normalize(p) {
    p = p && typeof p === "object" ? p : {};
    const kind = KIND_LABEL[p.kind] ? p.kind : "turn";
    const end = asNum(p.end) || Math.floor(Date.now() / 1000);
    return {
      v: asNum(p.v) || PAYLOAD_VERSION,
      id: asText(p.id, "x-" + end + "-" + Math.random().toString(36).slice(2, 8)),
      kind: kind,
      project: asText(p.project, "(알 수 없음)"),
      title: asText(p.title, KIND_LABEL[kind]),
      summary: asList(p.summary),
      prompt: asText(p.prompt, ""),
      files: asList(p.files),
      filesMore: asNum(p.files_more),
      results: asList(p.results),
      start: asNum(p.start) || end,
      end: end,
      unfinished: p.unfinished === true,
      group: asText(p.group, ""),
      index: asNum(p.index),
      total: asNum(p.total),
      count: asNum(p.count),
    };
  }

  function kindLabel(item) {
    if (item.kind === "session" && item.unfinished) return "끊긴 세션";
    return KIND_LABEL[item.kind] || "알림";
  }

  /** "커밋 · 테스트". 바꾼 파일은 보여 주지 않는다 — 무엇을 했는지만(2026-12-18 사용자 결정) */
  function resultLine(item) {
    return item.results.join(" · ");
  }

  function formatDuration(sec) {
    sec = Math.max(0, Math.round(sec));
    if (sec < 60) return sec + "초";
    const m = Math.round(sec / 60);
    if (m < 60) return m + "분";
    const h = Math.floor(m / 60), rest = m % 60;
    return rest ? h + "시간 " + rest + "분" : h + "시간";
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  /** 받은 사람 시계 기준: "오늘 15:03" · "어제 09:10" · "12월 17일 15:03" · "2025년 12월 17일" */
  function formatTime(ts, nowMs) {
    const d = new Date(ts * 1000);
    const now = new Date(nowMs === undefined ? Date.now() : nowMs);
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
    const day0 = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diffDays = Math.round((day0(now) - day0(d)) / 86400000);
    if (diffDays === 0) return "오늘 " + hm;
    if (diffDays === 1) return "어제 " + hm;
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + "월 " + d.getDate() + "일 " + hm;
    return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일";
  }

  /** 알림 하나. 부팅 정리는 같은 묶음(group)끼리 한 알림을 갱신한다 — 프로젝트가 많아도 알림은 하나. */
  function notificationFor(item, groupItems) {
    const base = { icon: "icons/icon-192.png", badge: "icons/badge-96.png", timestamp: item.end * 1000 };
    if (item.kind === "digest") {
      const items = (groupItems && groupItems.length ? groupItems : [item])
        .slice().sort((a, b) => a.index - b.index);
      const total = items.reduce((s, x) => s + (x.count || 0), 0);
      // 몇 건인지보다 무엇을 했는지 — 프로젝트마다 제목 한 줄
      const lines = items.map((x) => x.project + ": " + x.title);
      return {
        title: "PC 작업 정리 · 프로젝트 " + items.length + "개" + (total ? " · " + total + "건" : ""),
        options: Object.assign(base, {
          body: lines.join("\n"), tag: "digest-" + item.group, renotify: false,
          data: { url: "./#/group/" + encodeURIComponent(item.group) },
        }),
      };
    }
    // PC 는 이제 작업 묶음을 turn 으로만 보낸다. session 머리말은 예전에 받은 기록용이다.
    const head = item.kind === "session"
      ? (item.unfinished ? "끊긴 세션: " : "세션 종료: ") : "작업 완료 · ";
    // 본문은 요약 줄만. 파일 수·결과 배지는 앱 상세 화면에서 본다.
    const body = item.summary.slice(0, NOTIFY_LINES).map((s) => "· " + s).join("\n");
    return {
      title: "[" + item.project + "] " + head + item.title,
      options: Object.assign(base, {
        body: body, tag: item.id, renotify: false,
        data: { url: "./#/item/" + encodeURIComponent(item.id) },
      }),
    };
  }

  /** 휴대폰 → PC 연결 코드. PC 의 `python -m notifier subscribe <코드>` 가 읽는다. */
  function subscriptionCode(subJson) {
    const json = JSON.stringify({ endpoint: subJson.endpoint, keys: subJson.keys });
    const b64 = typeof btoa === "function" ? btoa(json) : Buffer.from(json, "utf-8").toString("base64");
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function urlB64ToBytes(s) {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const b64 = (s + pad).replace(/-/g, "+").replace(/_/g, "/");
    const raw = typeof atob === "function" ? atob(b64) : Buffer.from(b64, "base64").toString("binary");
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  /** 목록 필터용: 최근에 받은 순서로 프로젝트 이름 */
  function projectsOf(items) {
    const seen = [];
    items.slice().sort((a, b) => b.end - a.end).forEach((x) => {
      if (seen.indexOf(x.project) < 0) seen.push(x.project);
    });
    return seen;
  }

  return {
    PAYLOAD_VERSION, KIND_LABEL, normalize, kindLabel, resultLine, formatDuration, formatTime,
    notificationFor, subscriptionCode, urlB64ToBytes, projectsOf,
  };
});
