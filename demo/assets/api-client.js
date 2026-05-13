/* Call Intelligence Engine — Live API Client
   يتصل بـ FastAPI، fallback تلقائي لوضع الديمو عند الفشل. */

(function () {
  'use strict';

  const API_BASE = (
    window.CIE_API_URL
    || localStorage.getItem('cie_api_url')
    || `${window.location.protocol}//${window.location.hostname}:8000/api/v1`
  );

  const SPEAKER_COLORS = ['purple', 'accent', 'coral', 'amber', 'blue', 'green', 'gray'];
  const state = { online: null, lastError: null, healthCheckedAt: 0 };

  async function _fetch(path, opts = {}) {
    const url = `${API_BASE}${path}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), opts.timeout || 10000);
    try {
      const response = await fetch(url, {
        ...opts,
        signal: controller.signal,
        headers: { 'Accept': 'application/json', ...(opts.headers || {}) },
      });
      clearTimeout(timeout);
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
      }
      state.online = true;
      return response;
    } catch (err) {
      clearTimeout(timeout);
      state.online = false;
      state.lastError = err.message;
      throw err;
    }
  }

  async function _get(path) { const r = await _fetch(path); return r.json(); }
  async function _post(path, body) {
    const r = await _fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return r.json();
  }

  async function _uploadFile(path, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const formData = new FormData();
      formData.append('file', file);
      xhr.open('POST', `${API_BASE}${path}`);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try { resolve(JSON.parse(xhr.responseText)); }
          catch (e) { reject(new Error('استجابة غير صالحة')); }
        } else {
          reject(new Error(`HTTP ${xhr.status}: ${xhr.responseText.slice(0, 200)}`));
        }
      };
      xhr.onerror = () => reject(new Error('فشل الاتصال'));
      xhr.send(formData);
    });
  }

  function _secondsToTimeStamp(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function _adaptCall(c) {
    const dur = c.duration_sec || 0;
    const mins = Math.floor(dur / 60), secs = Math.floor(dur % 60);
    const created = c.created_at ? new Date(c.created_at) : new Date();
    return {
      id: c.call_id, title: c.call_id, topic: 'مكالمة محلَّلة',
      date: created.toISOString().split('T')[0], time: created.toTimeString().slice(0, 5),
      duration: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
      duration_sec: dur, speakers: [], confidence: 90,
      flags: c.watchlist_hits || 0, is_active: false, keywords: [],
      _backend_status: c.status, _has_nlp: c.has_nlp, _has_kg: c.has_kg,
    };
  }

  function _adaptCallDetails(cd) {
    const segs = cd.segments || [];
    const spkrs = [...new Set(segs.map(s => s.speaker_name).filter(Boolean))];
    const avgConf = segs.length
      ? Math.round(segs.reduce((sum, s) => sum + (s.confidence || 0), 0) / segs.length * 100)
      : 90;
    const dur = cd.duration_sec || 0;
    const mins = Math.floor(dur / 60), secs = Math.floor(dur % 60);
    return {
      id: cd.call_id, title: cd.call_id, topic: cd.metadata?.topic || 'مكالمة محلَّلة',
      date: new Date().toISOString().split('T')[0], time: '00:00',
      duration: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
      duration_sec: dur, speakers: spkrs, confidence: avgConf,
      flags: 0, is_active: false, keywords: [],
      transcript_lines: segs.map(s => ({
        call_id: cd.call_id, speaker_name: s.speaker_name,
        speaker_slot: `s${(spkrs.indexOf(s.speaker_name) % 4) + 1}`,
        time_stamp: _secondsToTimeStamp(s.start || 0),
        text: s.text, confidence: s.confidence,
      })),
    };
  }

  function _adaptEntity(e) {
    const tm = {
      PERSON: { entity_type: 'person', label: 'أشخاص' },
      LOCATION: { entity_type: 'event', label: 'أماكن' },
      ORGANIZATION: { entity_type: 'event', label: 'منظمات' },
      DATE: { entity_type: 'time', label: 'أزمنة' },
      TIME: { entity_type: 'time', label: 'أزمنة' },
      MONEY: { entity_type: 'event', label: 'مبالغ' },
      KEYWORD: { entity_type: 'coded', label: 'كلمات مشفّرة محتملة' },
      PHONE: { entity_type: 'event', label: 'هواتف' },
      EMAIL: { entity_type: 'event', label: 'بريد' },
    };
    const m = tm[e.type] || { entity_type: 'event', label: e.type };
    return {
      entity_type: m.entity_type, label: m.label, value: e.text,
      _confidence: e.confidence, _review_status: e.review_status, _id: e.id,
    };
  }

  function _adaptSpeaker(s, idx = 0) {
    const statusMap = { stable: 'stable', new: 'new', unstable: 'unstable', unknown: 'unstable' };
    return {
      id: s.speaker_id, name: s.name,
      role: s.status === 'stable' ? 'متحدث مستقر' : 'متحدث جديد',
      color: SPEAKER_COLORS[idx % SPEAKER_COLORS.length],
      initials: (s.name || '?').substring(0, 2),
      total_calls: s.n_clips || 0, total_minutes: 0, total_words: 0,
      avg_confidence: 90, voiceprint_status: statusMap[s.status] || 'new',
      first_seen: '', last_seen: '',
    };
  }

  function _adaptGraph(g) {
    const tm = {
      Person: 'person', Speaker: 'person', Location: 'event', Organization: 'event',
      Date: 'time', Time: 'time', Money: 'event', Keyword: 'keyword',
      Event: 'event', Call: 'call', Phone: 'event', Email: 'event',
    };
    return {
      nodes: (g.nodes || []).map(n => ({ id: n.id, type: tm[n.type] || 'event', label: n.label, sub: n.type })),
      edges: (g.links || []).map(l => ({ source: l.source, target: l.target, label: l.label || l.type })),
    };
  }

  const _fallbackApi = window.api;

  const liveApi = {
    _isLive: true, _state: state, _baseUrl: API_BASE,

    async health() {
      try {
        const d = await _get('/health');
        state.healthCheckedAt = Date.now();
        return { status: d.status, service: d.service };
      } catch (e) {
        return { status: 'offline', service: 'Demo Mode (Fallback)', error: e.message };
      }
    },

    async stats() {
      try {
        const d = await _get('/reports/summary');
        return {
          total_calls: d.total_calls || 0,
          total_speakers: d.total_speakers || 0,
          total_keywords: d.total_entities || 0,
          avg_accuracy: 90,
        };
      } catch (e) { return _fallbackApi.stats(); }
    },

    async calls(params = {}) {
      try {
        const data = await _get('/calls');
        let list = data.map(_adaptCall);
        if (list.length <= 10) {
          await Promise.all(list.slice(0, 10).map(async (call) => {
            try {
              const d = await _get(`/calls/${encodeURIComponent(call.id)}`);
              call.speakers = [...new Set((d.segments || []).map(s => s.speaker_name))];
              if (d.segments?.length) {
                const avg = d.segments.reduce((a, s) => a + (s.confidence || 0), 0) / d.segments.length;
                call.confidence = Math.round(avg * 100);
              }
            } catch (e) {}
          }));
        }
        if (params.filter === 'flagged') list = list.filter(c => c.flags > 0);
        else if (params.filter === 'high-conf') list = list.filter(c => c.confidence >= 93);
        if (params.search) {
          list = list.filter(c => c.title.includes(params.search) || c.id.includes(params.search));
        }
        if (params.limit) list = list.slice(0, parseInt(params.limit));
        return list;
      } catch (e) { return _fallbackApi.calls(params); }
    },

    async call(id) {
      try {
        const [d, ents] = await Promise.all([
          _get(`/calls/${encodeURIComponent(id)}`),
          _get(`/calls/${encodeURIComponent(id)}/entities`).catch(() => []),
        ]);
        const a = _adaptCallDetails(d);
        a.entities = (ents || []).map(_adaptEntity).map(e => ({ ...e, call_id: id }));
        return a;
      } catch (e) { return _fallbackApi.call(id); }
    },

    async relatedCalls(id) {
      try {
        const all = await this.calls();
        return all.filter(c => c.id !== id).slice(0, 4);
      } catch (e) { return _fallbackApi.relatedCalls(id); }
    },

    async speakers(params = {}) {
      try {
        let list = (await _get('/speakers')).map(_adaptSpeaker);
        if (params.filter && params.filter !== 'all') list = list.filter(s => s.voiceprint_status === params.filter);
        if (params.search) list = list.filter(sp => sp.name.includes(params.search) || sp.id.includes(params.search));
        return list;
      } catch (e) { return _fallbackApi.speakers(params); }
    },

    async speaker(id) {
      try { return _adaptSpeaker(await _get(`/speakers/${encodeURIComponent(id)}`)); }
      catch (e) { return _fallbackApi.speaker(id); }
    },

    async speakerCalls(id) {
      try {
        const sp = await _get(`/speakers/${encodeURIComponent(id)}`);
        const all = await this.calls();
        return all.filter(c => (sp.participated_in || []).includes(c.id));
      } catch (e) { return _fallbackApi.speakerCalls(id); }
    },

    async codedTerms() {
      try {
        const calls = await this.calls();
        const tbn = {};
        await Promise.all(calls.map(async c => {
          try {
            const ms = await _get(`/calls/${encodeURIComponent(c.id)}/watchlist`);
            for (const m of (ms || [])) {
              if (!tbn[m.term]) {
                tbn[m.term] = {
                  term: m.term, occurrences: 0,
                  first_seen: c.date, last_seen: c.date,
                  risk: 'medium', call_ids: [],
                };
              }
              const t = tbn[m.term];
              t.occurrences += 1;
              if (!t.call_ids.includes(c.id)) t.call_ids.push(c.id);
              if (c.date < t.first_seen) t.first_seen = c.date;
              if (c.date > t.last_seen) t.last_seen = c.date;
              t.risk = t.occurrences >= 5 ? 'high' : (t.occurrences >= 3 ? 'medium' : 'low');
            }
          } catch (e) {}
        }));
        return Object.values(tbn).sort((a, b) => b.occurrences - a.occurrences);
      } catch (e) { return _fallbackApi.codedTerms(); }
    },

    async reports(params = {}) {
      try {
        const s = await _get('/reports/summary');
        const today = new Date().toISOString().split('T')[0];
        let list = [
          { id: 'R-summary', title: 'ملخص شامل للنظام', report_type: 'يومي', date: today, size: '— KB', icon: 'stats', summary: `${s.total_calls} مكالمة، ${s.total_entities} كيان`, _backend: s },
          { id: 'R-network', title: 'تحليل شبكة المعرفة', report_type: 'شبكة', date: today, size: '— KB', icon: 'network', summary: `${s.total_kg_nodes} عقدة، ${s.total_kg_edges} علاقة`, _backend: s },
          { id: 'R-watchlist', title: 'كشف المصطلحات المراقَبة', report_type: 'كلمات', date: today, size: '— KB', icon: 'alert', summary: `${s.watchlist_alerts} تطابق watchlist`, _backend: s },
        ];
        if (params.filter && params.filter !== 'all') list = list.filter(r => r.report_type === params.filter);
        if (params.search) list = list.filter(r => r.title.includes(params.search));
        return list;
      } catch (e) { return _fallbackApi.reports(params); }
    },

    async report(id) {
      try {
        const all = await this.reports();
        const r = all.find(x => x.id === id);
        if (r) return r;
        throw new Error('Report not found');
      } catch (e) { return _fallbackApi.report(id); }
    },

    async graph() {
      try { return _adaptGraph(await _get('/graph')); }
      catch (e) { return _fallbackApi.graph(); }
    },

    async supportedFormats() { return { audio: AUDIO_EXTS, transcript: TRANSCRIPT_EXTS }; },

    async listUploads() {
      try {
        const calls = await this.calls();
        return calls.map(c => ({
          id: `upload-${c.id}`, call_id: c.id,
          filename: `${c.id}.wav`, title: c.title,
          uploaded_at: c.date, size_bytes: 0,
          type: 'audio', status: 'processed',
        }));
      } catch (e) { return _fallbackApi.listUploads(); }
    },

    async uploadFile(file, { title, createCall = true, onProgress } = {}) {
      try {
        const d = await _uploadFile('/uploads', file, onProgress);
        return {
          success: true,
          attachment: {
            id: `upload-${d.call_id}`, call_id: d.call_id,
            filename: file.name, title: title || d.filename,
            uploaded_at: new Date().toISOString(),
            size_bytes: d.size_bytes, type: 'audio', status: d.status,
          },
          call_id: d.call_id, transcript_preview: [],
          message: d.message || 'تم الرفع، المعالجة جارية',
          job_id: d.message?.match(/job_[^\s]+/)?.[0],
        };
      } catch (e) {
        console.warn('[CIE] fallback للديمو:', e.message);
        return _fallbackApi.uploadFile(file, { title, createCall, onProgress });
      }
    },

    async deleteUpload(id) { return { success: true }; },

    async getCallEntities(callId) { return _get(`/calls/${encodeURIComponent(callId)}/entities`); },
    async getCallEvents(callId) { return _get(`/calls/${encodeURIComponent(callId)}/events`); },
    async submitReview(callId, entityId, review) {
      return _post(`/calls/${encodeURIComponent(callId)}/reviews/${encodeURIComponent(entityId)}`, review);
    },
    async getPendingReviews(limit = 50) { return _get(`/reviews/pending?limit=${limit}`); },
    async getJob(jobId) { return _get(`/jobs/${encodeURIComponent(jobId)}`); },
    async listJobs(limit = 20) { return _get(`/jobs?limit=${limit}`); },
  };

  window.api = liveApi;
  window.CIE_API = {
    isLive: () => state.online === true,
    isOffline: () => state.online === false,
    baseUrl: API_BASE, state,
    fallbackApi: _fallbackApi, liveApi,
    setBaseUrl(url) { localStorage.setItem('cie_api_url', url); location.reload(); },
  };

  async function _updateStatusPill() {
    const pill = document.getElementById('status-pill');
    const txt = document.getElementById('status-text');
    if (!pill || !txt) return;
    try {
      const h = await liveApi.health();
      if (h.status === 'ok') {
        txt.textContent = 'LIVE';
        pill.style.background = 'rgba(34, 197, 94, 0.08)';
        pill.style.borderColor = 'rgba(34, 197, 94, 0.35)';
        pill.style.color = 'var(--green)';
        const dot = pill.querySelector('.pulse-dot');
        if (dot) dot.style.background = 'var(--green)';
      } else txt.textContent = 'OFFLINE';
    } catch (e) { txt.textContent = 'OFFLINE'; }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(_updateStatusPill, 200));
  } else { setTimeout(_updateStatusPill, 200); }
})();
