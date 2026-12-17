(() => {
  "use strict";

  const STORAGE_PREFIX = "windlab:v3:";

  /**
   * Seamless-loop Web Audio API drone player designed for iPad Safari.
   */
  class DronePlayer {
    constructor(tracks) {
      this.tracks = tracks;
      this.selectedTrackId = tracks[0]?.id ?? null;
      this.audioCtx = null;
      this.masterGain = null;
      this.currentSource = null;
      this.bufferCache = new Map();
      this.isPlaying = false;
      this.isLoading = false;
      this.volume = this._loadVolume();
      this.onStateChange = null;
    }

    _loadVolume() {
      try {
        const saved = localStorage.getItem(`${STORAGE_PREFIX}volume`);
        if (saved !== null) {
          const parsed = Number(saved);
          if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 1) {
            return parsed;
          }
        }
      } catch (_) {
        // Ignore storage errors
      }
      return 0.65;
    }

    _saveVolume(val) {
      try {
        localStorage.setItem(`${STORAGE_PREFIX}volume`, String(val));
      } catch (_) {
        // Ignore
      }
    }

    _ensureContext() {
      if (!this.audioCtx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.audioCtx = new AudioCtx();
        this.masterGain = this.audioCtx.createGain();
        this.masterGain.gain.setValueAtTime(0.0001, this.audioCtx.currentTime);
        this.masterGain.connect(this.audioCtx.destination);
      }
      if (this.audioCtx.state === "suspended") {
        return this.audioCtx.resume();
      }
      return Promise.resolve();
    }

    getTrack(trackId) {
      return this.tracks.find((t) => t.id === trackId) || this.tracks[0];
    }

    async _loadBuffer(track) {
      if (this.bufferCache.has(track.id)) {
        return this.bufferCache.get(track.id);
      }
      const res = await fetch(track.url);
      if (!res.ok) {
        throw new Error(`音源の読み込みに失敗しました (${res.status})`);
      }
      const arrayBuffer = await res.arrayBuffer();
      const decoded = await this.audioCtx.decodeAudioData(arrayBuffer);
      this.bufferCache.set(track.id, decoded);
      return decoded;
    }

    setVolume(linearValue) {
      this.volume = Math.max(0, Math.min(1, linearValue));
      this._saveVolume(this.volume);
      if (this.audioCtx && this.masterGain && this.isPlaying) {
        const now = this.audioCtx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(Math.max(0.0001, this.volume), now, 0.03);
      }
    }

    async selectTrack(trackId, autoPlayIfStopped = false) {
      const target = this.getTrack(trackId);
      if (!target) return;
      const changed = this.selectedTrackId !== target.id;
      this.selectedTrackId = target.id;

      if (this.isPlaying && changed) {
        await this.play(target.id);
      } else if (!this.isPlaying && autoPlayIfStopped) {
        await this.play(target.id);
      } else {
        this._emit();
      }
    }

    async toggle() {
      if (this.isPlaying) {
        this.stop();
      } else {
        await this.play(this.selectedTrackId);
      }
    }

    async play(trackId) {
      const track = this.getTrack(trackId || this.selectedTrackId);
      if (!track) return;
      this.selectedTrackId = track.id;
      this.isLoading = true;
      this._emit();

      try {
        await this._ensureContext();
        const buffer = await this._loadBuffer(track);

        if (this.currentSource) {
          try {
            this.currentSource.stop();
            this.currentSource.disconnect();
          } catch (_) {
            // Already stopped
          }
          this.currentSource = null;
        }

        const source = this.audioCtx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.loopStart = 0;
        source.loopEnd = buffer.duration;
        source.connect(this.masterGain);

        const now = this.audioCtx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(0.0001, now);
        this.masterGain.gain.linearRampToValueAtTime(Math.max(0.0001, this.volume), now + 0.09);

        source.start(now);
        this.currentSource = source;
        this.isPlaying = true;
      } catch (err) {
        console.error(err);
        this.isPlaying = false;
        alert("音がうまく鳴らなかったみたいです。ページを開き直して、もう一度試してみてください！");
      } finally {
        this.isLoading = false;
        this._emit();
      }
    }

    stop() {
      if (!this.isPlaying && !this.currentSource) {
        this._emit();
        return;
      }
      const sourceToStop = this.currentSource;
      this.currentSource = null;
      this.isPlaying = false;

      if (this.audioCtx && this.masterGain && sourceToStop) {
        const now = this.audioCtx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
        this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.08);
        window.setTimeout(() => {
          try {
            sourceToStop.stop();
            sourceToStop.disconnect();
          } catch (_) {
            // Ignore
          }
        }, 100);
      }
      this._emit();
    }

    _emit() {
      if (typeof this.onStateChange === "function") {
        this.onStateChange({
          selectedTrack: this.getTrack(this.selectedTrackId),
          isPlaying: this.isPlaying,
          isLoading: this.isLoading,
          volume: this.volume,
        });
      }
    }
  }

  // State
  let prescriptions = [];
  let currentRx = null;
  let droneTracks = [];
  let player = null;

  // Storage helpers
  function getStepState(rxId) {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}steps:${rxId}`);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function saveStepState(rxId, state) {
    try {
      localStorage.setItem(`${STORAGE_PREFIX}steps:${rxId}`, JSON.stringify(state));
    } catch (_) {
      // Ignore
    }
  }

  function getConditionState(rxId) {
    try {
      return localStorage.getItem(`${STORAGE_PREFIX}cond:${rxId}`) || "";
    } catch (_) {
      return "";
    }
  }

  function saveConditionState(rxId, val) {
    try {
      localStorage.setItem(`${STORAGE_PREFIX}cond:${rxId}`, val);
    } catch (_) {
      // Ignore
    }
  }

  // 公開日の新しい順（同日なら ID の大きい順）。scripts/export_notion.py の並びと揃える。
  function compareNewestFirst(a, b) {
    const dateA = a.published_date || "";
    const dateB = b.published_date || "";
    if (dateA !== dateB) return dateA < dateB ? 1 : -1;
    if (a.id === b.id) return 0;
    return a.id < b.id ? 1 : -1;
  }

  function getStepProgress(rx) {
    const state = getStepState(rx.id);
    const steps = rx.steps || [];
    const done = steps.filter((s) => Boolean(state[s.id])).length;
    return { done, total: steps.length };
  }

  function updateProgressUI(rx) {
    const { done, total } = getStepProgress(rx);
    document.getElementById("checklist-count").textContent = `試した ${done} / ${total}`;
  }

  function buildFormUrl(rx, conditionVal) {
    const cfg = rx.feedback_form?.google_form;
    if (!cfg || !cfg.base_url) return { url: "", isPrefilled: false };

    const params = new URLSearchParams();
    let hasPrefill = false;

    if (cfg.entry_ids?.condition_fatigue && conditionVal) {
      const mapped = cfg.condition_value_map?.[String(conditionVal)] || String(conditionVal);
      params.set(cfg.entry_ids.condition_fatigue, mapped);
      hasPrefill = true;
    }

    if (!hasPrefill) {
      return { url: cfg.base_url, isPrefilled: false };
    }
    params.set("usp", "pp_url");
    return { url: `${cfg.base_url}?${params.toString()}`, isPrefilled: true };
  }

  function bindDrawerToggle(btnId, drawerId) {
    const btn = document.getElementById(btnId);
    const drawer = document.getElementById(drawerId);
    if (!btn || !drawer) return;
    btn.addEventListener("click", () => {
      const isOpen = btn.getAttribute("aria-expanded") === "true";
      btn.setAttribute("aria-expanded", String(!isOpen));
      drawer.hidden = isOpen;
    });
  }

  function renderDroneTracksUI(state) {
    const container = document.getElementById("drone-tracks");
    container.innerHTML = "";
    for (const track of droneTracks) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "track-btn" + (state.selectedTrack?.id === track.id ? " selected" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(state.selectedTrack?.id === track.id));
      btn.innerHTML = `<span class="track-btn-title">${escapeHtml(track.short_label)}</span>`;
      btn.addEventListener("click", () => {
        player.selectTrack(track.id, false);
      });
      container.appendChild(btn);
    }

    const statusEl = document.getElementById("drone-status");
    const tuningEl = document.getElementById("drone-tuning-note");
    const toggleBtn = document.getElementById("drone-toggle-btn");
    const iconEl = document.getElementById("drone-play-icon");
    const labelEl = document.getElementById("drone-toggle-label");

    if (state.selectedTrack) {
      tuningEl.textContent = `${state.selectedTrack.label}（${state.selectedTrack.tuning_note}）`;
    }

    if (state.isLoading) {
      statusEl.textContent = "読み込み中...";
      statusEl.classList.remove("playing");
      toggleBtn.classList.remove("playing");
      toggleBtn.setAttribute("aria-pressed", "false");
      iconEl.textContent = "…";
      labelEl.textContent = "音源を準備中";
    } else if (state.isPlaying) {
      statusEl.textContent = "再生中";
      statusEl.classList.add("playing");
      toggleBtn.classList.add("playing");
      toggleBtn.setAttribute("aria-pressed", "true");
      iconEl.textContent = "■";
      labelEl.textContent = "音を止める";
    } else {
      statusEl.textContent = "停止中";
      statusEl.classList.remove("playing");
      toggleBtn.classList.remove("playing");
      toggleBtn.setAttribute("aria-pressed", "false");
      iconEl.textContent = "▶";
      labelEl.textContent = "基準の音を鳴らす";
    }
  }

  function renderPrescription(rx) {
    currentRx = rx;
    const serviceName = rx.service_name || "吹奏楽研究";
    const copy = rx.copy || {};

    document.title = `${serviceName}`;
    document.getElementById("service-name").textContent = serviceName;
    document.getElementById("school-unit").textContent = `${rx.school_unit || ""} / 金管セクション`;
    document.getElementById("guidance-priority-text").textContent = rx.guidance_priority_notice || "";

    // Verbatim copy blocks (character-for-character)
    if (copy.top_intro) {
      document.getElementById("top-intro-text").textContent = copy.top_intro;
    }
    if (copy.hints_intro) {
      document.getElementById("hints-intro-text").textContent = copy.hints_intro;
    }
    if (copy.drone_intro) {
      document.getElementById("drone-intro-text").textContent = copy.drone_intro;
    }
    if (copy.letter_prompt) {
      document.getElementById("letter-prompt-text").textContent = copy.letter_prompt;
    }

    // Hints Hero
    document.getElementById("rx-week").textContent = rx.week_label || "";
    document.getElementById("rx-duration").textContent = `目安 ${rx.duration_minutes}分`;
    document.getElementById("rx-fatigue-chip").textContent = `バテやすさ ${rx.fatigue_level}/${rx.fatigue_max || 5}`;
    document.getElementById("rx-title").textContent = rx.title || "";

    const extLink = document.getElementById("notion-external-link");
    if (rx.external_links?.notion_detail_url) {
      extLink.href = rx.external_links.notion_detail_url;
      extLink.textContent = rx.external_links.notion_detail_label || "Notionで詳細を見る ↗";
      extLink.hidden = false;
    } else {
      extLink.hidden = true;
    }

    // Collapsed Sources Drawer
    document.getElementById("rx-section").textContent = rx.target_section || "";
    document.getElementById("rx-summary").textContent = rx.summary || "";
    const sourcesEl = document.getElementById("primary-sources-list");
    sourcesEl.innerHTML = "";
    // status: "placeholder" は書名が未定の仮データなので、生徒の画面には出さない
    const sources = (rx.primary_sources || []).filter((src) => src.status !== "placeholder");
    document.querySelector("#sources-drawer .drawer-subhead").hidden = sources.length === 0;
    sourcesEl.hidden = sources.length === 0;
    document.querySelector("#sources-toggle-btn span").textContent =
      sources.length > 0 ? "もとにした本や曲を見る" : "どんなヒントか見る";
    for (const src of sources) {
      const li = document.createElement("li");
      li.className = "source-item";
      li.innerHTML = `
        <span class="source-cat">${escapeHtml(src.category)}</span>
        <div class="source-title">${escapeHtml(src.title)}</div>
        <div class="source-ref">${escapeHtml(src.reference)}</div>
      `;
      sourcesEl.appendChild(li);
    }

    // Concise Steps List (Details Collapsed by Default)
    const stepsEl = document.getElementById("steps-container");
    stepsEl.innerHTML = "";
    const stepState = getStepState(rx.id);
    document.getElementById("steps-help").hidden = !(rx.steps || []).some((s) => s.goal);

    for (const step of rx.steps || []) {
      const isDone = Boolean(stepState[step.id]);
      const track = step.drone_id ? player?.getTrack(step.drone_id) : null;
      // コツが書かれていないステップでは「コツを見る」を出さない
      const hasDetails = Boolean(step.goal || step.listen_for || step.instructions?.length);
      const choicesHtml = (step.choices || [])
        .map((line) => `<li>${escapeHtml(line)}</li>`)
        .join("");
      const card = document.createElement("article");
      card.className = "step-card" + (isDone ? " step-done" : "");

      const instructionsHtml = (step.instructions || [])
        .map((line) => `<li>${escapeHtml(line)}</li>`)
        .join("");

      const detailId = `step-detail-${step.id}`;

      card.innerHTML = `
        <div class="step-main-row">
          <label class="step-check-wrap" aria-label="ポイント${escapeHtml(String(step.order))}を試したにする">
            <input type="checkbox" ${isDone ? "checked" : ""}>
          </label>
          <div class="step-body">
            <div class="step-top-line">
              <h4 class="step-title">${escapeHtml(String(step.order))}. ${escapeHtml(step.title)}</h4>
              ${
                step.duration_minutes
                  ? `<span class="step-duration">目安 ${escapeHtml(String(step.duration_minutes))}分</span>`
                  : ""
              }
            </div>
            <p class="step-short-action">${escapeHtml(step.short_action || step.goal || "")}</p>
            ${choicesHtml ? `<ul class="step-choices">${choicesHtml}</ul>` : ""}
            <div class="step-action-row"${track || hasDetails ? "" : " hidden"}>
              ${
                track
                  ? `<button type="button" class="step-drone-btn" data-drone-id="${escapeHtml(track.id)}">
                       ♪ ${escapeHtml(track.short_label)}を鳴らす
                     </button>`
                  : ""
              }
              <button
                type="button"
                class="detail-toggle-btn"
                ${hasDetails ? "" : "hidden"}
                aria-expanded="false"
                aria-controls="${escapeHtml(detailId)}"
              >
                <span>コツを見る</span>
                <span class="chevron" aria-hidden="true">▾</span>
              </button>
            </div>
            <div class="step-details" id="${escapeHtml(detailId)}" hidden>
              <p class="step-goal"><strong>ねらい：</strong>${escapeHtml(step.goal || "")}</p>
              <ol class="step-instructions">${instructionsHtml}</ol>
              <div class="tips-grid">
                <div class="tip-box tip-listen">
                  <span class="tip-label">聴くポイント</span>
                  ${escapeHtml(step.listen_for || "")}
                </div>
                <div class="tip-box">
                  <span class="tip-label">トロンボーンの人へ</span>
                  ${escapeHtml(step.trombone_tip || "")}
                </div>
                <div class="tip-box">
                  <span class="tip-label">金管のみなさんへ</span>
                  ${escapeHtml(step.brass_tip || "")}
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      const cb = card.querySelector('input[type="checkbox"]');
      cb.addEventListener("change", () => {
        const latest = getStepState(rx.id);
        latest[step.id] = cb.checked;
        saveStepState(rx.id, latest);
        card.classList.toggle("step-done", cb.checked);
        updateProgressUI(rx);
      });

      const droneBtn = card.querySelector(".step-drone-btn");
      if (droneBtn) {
        droneBtn.addEventListener("click", () => {
          player.play(droneBtn.dataset.droneId);
        });
      }

      const detailBtn = card.querySelector(".detail-toggle-btn");
      const detailBox = card.querySelector(".step-details");
      detailBtn.addEventListener("click", () => {
        const isOpen = detailBtn.getAttribute("aria-expanded") === "true";
        detailBtn.setAttribute("aria-expanded", String(!isOpen));
        detailBox.hidden = isOpen;
      });

      stepsEl.appendChild(card);
    }

    // Compact Fatigue Card
    document.getElementById("fatigue-quick-rule").textContent = rx.fatigue_quick_rule || "";
    document.getElementById("fatigue-note").textContent = rx.fatigue_note || "";
    const rulesEl = document.getElementById("fatigue-rules-list");
    rulesEl.innerHTML = "";
    for (const rule of rx.fatigue_rules || []) {
      const li = document.createElement("li");
      li.innerHTML = `<strong>${escapeHtml(rule.title)}</strong>${escapeHtml(rule.detail)}`;
      rulesEl.appendChild(li);
    }

    // Letter Form Card
    renderLetterFormUI(rx);
    updateProgressUI(rx);

    if (player && rx.default_drone_id && !player.isPlaying) {
      player.selectTrack(rx.default_drone_id, false);
    }
  }

  function renderLetterFormUI(rx) {
    const fbCfg = rx.feedback_form || {};
    const condVal = getConditionState(rx.id);

    const headingEl = document.getElementById("hero-letter-heading");
    if (headingEl && fbCfg.form_title) {
      headingEl.textContent = fbCfg.form_title;
    }

    // Condition 1-5 quick local memo
    const scaleEl = document.getElementById("lip-fatigue-scale");
    scaleEl.innerHTML = "";
    for (let i = 1; i <= 5; i += 1) {
      const isSelected = String(condVal) === String(i);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "scale-btn" + (isSelected ? " selected" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(isSelected));
      btn.textContent = String(i);
      btn.addEventListener("click", () => {
        saveConditionState(rx.id, String(i));
        renderLetterFormUI(rx);
      });
      scaleEl.appendChild(btn);
    }

    const feedbackEl = document.getElementById("eval-feedback");
    if (condVal) {
      const mapped = fbCfg.google_form?.condition_value_map?.[String(condVal)] || condVal;
      feedbackEl.textContent = `このiPadにメモ済み：${mapped}`;
    } else {
      feedbackEl.textContent = "";
    }

    const actionEl = document.getElementById("eval-form-action");
    const formCfg = fbCfg.google_form;
    if (formCfg?.enabled && formCfg.base_url) {
      const { url, isPrefilled } = buildFormUrl(rx, condVal);
      const btnLabel = isPrefilled
        ? "お便りフォームを開く（疲れ具合入り） ↗"
        : "お便りフォームを開く ↗";
      actionEl.innerHTML = `
        <a class="form-link-btn" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">
          ${btnLabel}
        </a>
      `;
    } else {
      actionEl.innerHTML = "";
    }

    // Collapsed 7-field schema list
    const schemaEl = document.getElementById("form-schema-list");
    schemaEl.innerHTML = "";
    for (const fld of fbCfg.schema_fields || []) {
      const li = document.createElement("li");
      const opts = fld.options ? fld.options.join(" / ") : "";
      li.innerHTML = `<strong>${escapeHtml(fld.label)}</strong>${
        opts ? `：${escapeHtml(opts)}` : ""
      }`;
      schemaEl.appendChild(li);
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  async function init() {
    bindDrawerToggle("sources-toggle-btn", "sources-drawer");
    bindDrawerToggle("fatigue-toggle-btn", "fatigue-drawer");
    bindDrawerToggle("form-schema-toggle-btn", "form-schema-drawer");

    try {
      const [rxRes, audioRes] = await Promise.all([
        fetch("data/prescriptions.json", { cache: "no-cache" }),
        fetch("audio/manifest.json", { cache: "no-cache" }),
      ]);
      if (!rxRes.ok || !audioRes.ok) {
        throw new Error("データの読み込みに失敗しました");
      }
      const rxBundle = await rxRes.json();
      prescriptions = (rxBundle.prescriptions || []).sort(compareNewestFirst);
      droneTracks = await audioRes.json();

      player = new DronePlayer(droneTracks);
      player.onStateChange = renderDroneTracksUI;

      const volSlider = document.getElementById("drone-volume");
      const volValue = document.getElementById("drone-volume-value");
      const initialPct = Math.round(player.volume * 100);
      volSlider.value = String(initialPct);
      volValue.textContent = `${initialPct}%`;
      volSlider.addEventListener("input", () => {
        const pct = Number(volSlider.value);
        volValue.textContent = `${pct}%`;
        player.setVolume(pct / 100);
      });

      document.getElementById("drone-toggle-btn").addEventListener("click", () => {
        player.toggle();
      });

      document.getElementById("reset-checklist-btn").addEventListener("click", () => {
        if (!currentRx) return;
        saveStepState(currentRx.id, {});
        renderPrescription(currentRx);
      });

      const selectEl = document.getElementById("prescription-select");
      selectEl.innerHTML = "";
      for (const rx of prescriptions) {
        const opt = document.createElement("option");
        opt.value = rx.id;
        opt.textContent = `${rx.week_label}：${rx.title}`;
        selectEl.appendChild(opt);
      }
      if (prescriptions.length <= 1) {
        selectEl.hidden = true;
      }

      const urlRxId = new URLSearchParams(window.location.search).get("rx");
      const initialRx = prescriptions.find((p) => p.id === urlRxId) || prescriptions[0];
      if (initialRx) {
        selectEl.value = initialRx.id;
        renderPrescription(initialRx);
      }

      selectEl.addEventListener("change", () => {
        const picked = prescriptions.find((p) => p.id === selectEl.value);
        if (picked) {
          renderPrescription(picked);
        }
      });

      renderDroneTracksUI({
        selectedTrack: player.getTrack(player.selectedTrackId),
        isPlaying: false,
        isLoading: false,
        volume: player.volume,
      });
    } catch (err) {
      console.error(err);
      document.getElementById("rx-title").textContent = "ヒントを読み込めませんでした。ページを開き直してみてください！";
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
