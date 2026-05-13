/* ═══════════════════════════════════════════════════════
   Call Intelligence Engine — LIVE Mode (Connected to API)
   نفس واجهة `api` من الديمو، لكن تستدعي FastAPI الحقيقي.
   ═══════════════════════════════════════════════════════ */

const API_BASE_URL = window.CIE_API_URL || `${window.location.protocol}//${window.location.host}/api/v1`;
const REQUEST_TIMEOUT_MS = 30000;
const SPEAKER_COLORS = ['purple', 'accent', 'coral', 'amber', 'blue', 'green', 'gray'];

function getSpeakerColor(speakerId) {
  if (!speakerId) return 'gray';
  let hash = 0;
  for (let i = 0; i < speakerId.length; i++) {
    hash = ((hash << 5) - hash) + speakerId.charCodeAt(i);
    hash |= 0;
  }
  return SPEAKER_COLORS[Math.abs(hash) % SPEAKER_COLORS.length];
}

function getSpeakerInitials(name) {
  if (!name) return '؟';
  const t = name.trim();
  if (t.length <= 2) return t;
  const parts = t.split(/\s+/);
  if (parts.length >= 2) return parts[0][0] + parts[1][0];
  return t.substring(0, 2);
}

async function fetchAPI(path, options = {}) {
  const url = `${API_BASE_URL}${path}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
    clearTimeout(timeoutId);
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ detail: response.statusText }));
      throw new Error(errorData.detail || `HTTP ${response.status}`);
    }
    return await response.json();
  } catch (e) {
    clearTimeout(timeoutId);
    if (e.name === 'AbortError') throw new Error('انتهت مهلة الطلب');
    throw e;
  }
}

function adaptCall(apiCall) {
  const created = apiCall.created_at ? new Date(apiCall.created_at) : new Date();
  const dur = apiCall.duration_sec || 0;
  return {
    id: apiCall.call_id,
    title: apiCall.title || apiCall.call_id,
    topic: apiCall.topic || (apiCall.has_nlp ? 'مكالمة محلَّلة' : 'مكالمة جديدة'),
    date: created.toISOString().split('T')[0],
    time: created.toTimeString().substring(0, 5),
    duration: formatDuration(dur),
    duration_sec: dur,
    speakers: apiCall.speakers || [],
    confidence: Math.round((apiCall.avg_confidence || 0.9) * 100),
    flags: apiCall.watchlist_hits || 0,
    is_active: apiCall.is_active || false,
    keywords: apiCall.keywords || [],
    n_segments: apiCall.n_segments || 0,
    status: apiCall.status || 'completed',
  };
}

function adaptSpeaker(apiSpeaker) {
  const roleMap = { stable: 'متحدث مُؤكَّد', new: 'متحدث جديد', unstable: 'متحدث غير مستقر', unknown: 'متحدث مجهول' };
  return {
    id: apiSpeaker.speaker_id,
    name: apiSpeaker.name,
    role: roleMap[apiSpeaker.status] || apiSpeaker.status,
    color: getSpeakerColor(apiSpeaker.speaker_id),
    initials: getSpeakerInitials(apiSpeaker.name),
    total_calls: (apiSpeaker.participated_in || apiSpeaker.source_clips || []).length,
    total_minutes: 0,
    total_words: 0,
    avg_confidence: 90,
    voiceprint_status: apiSpeaker.status,
    n_samples: apiSpeaker.n_samples,
    participated_in: apiSpeaker.participated_in || apiSpeaker.source_clips || [],
    first_seen: null,
    last_seen: null,
  };
}

function adaptTranscriptLines(segments) {
  const slotMap = {};
  return segments.map(seg => {
    if (!slotMap[seg.speaker_id]) slotMap[seg.speaker_id] = `s${Object.keys(slotMap).length + 1}`;
    return {
      call_id: seg.call_id,
      speaker_name: seg.speaker_name,
      speaker_slot: slotMap[seg.speaker_id],
      time_stamp: formatTimeStamp(seg.start),
      text: seg.text,
      confidence: seg.confidence,
    };
  });
}

function adaptEntities(apiEntities, callId) {
  const typeMap = {
    PERSON: { entity_type: 'person', label: 'أشخاص' },
    LOCATION: { entity_type: 'location', label: 'أماكن' },
    ORGANIZATION: { entity_type: 'organization', label: 'منظمات' },
    DATE: { entity_type: 'time', label: 'أزمنة' },
    TIME: { entity_type: 'time', label: 'أزمنة' },
    MONEY: { entity_type: 'money', label: 'مبالغ' },
    KEYWORD: { entity_type: 'coded', label: 'كلمات مفتاحية' },
    PHONE: { entity_type: 'contact', label: 'هواتف' },
    EMAIL: { entity_type: 'contact', label: 'بريد' },
  };
  return apiEntities.map(e => ({
    ...typeMap[e.type] || { entity_type: 'other', label: 'أخرى' },
    call_id: callId,
    value: e.text,
    confidence: e.confidence,
    review_status: e.review_status || 'pending',
    api_id: e.id,
  }));
}

function adaptWatchlistMatches(matches, callId) {
  return matches.map(m => ({
    call_id: callId,
    entity_type: 'coded',
    label: 'كلمات مشفّرة محتملة',
    value: m.matched_text || m.term,
    term: m.term,
    note: m.note,
    api_id: m.id,
  }));
}

function adaptGraph(apiGraph) {
  const typeAliasMap = {
    Person: 'person', Speaker: 'person', Location: 'location',
    Organization: 'organization', Call: 'call', Event: 'event',
    Keyword: 'keyword', Date: 'time', Time: 'time', Money: 'money',
  };
  return {
    nodes: (apiGraph.nodes || []).map(n => ({
      id: n.id,
      type: typeAliasMap[n.type] || (n.type || '').toLowerCase(),
      label: n.label,
      sub: n.type,
      color: n.color,
      size: n.size,
      mention_count: (n.properties || {}).mention_count || 0,
    })),
    edges: (apiGraph.links || []).map(l => ({
      source: l.source,
      target: l.target,
      label: l.label || l.type,
      weight: l.weight || 1,
    })),
  };
}

function formatDuration(sec) {
  if (!sec) return '00:00';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatTimeStamp(sec) {
  if (sec == null) return '00:00';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getExt(filename) {
  const m = filename.match(/\.[^.]+$/);
  return m ? m[0].toLowerCase() : '';
}

const AUDIO_EXTS = ['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac', '.wma', '.opus', '.webm'];
const TRANSCRIPT_EXTS = ['.txt', '.srt', '.vtt', '.json', '.csv', '.md'];
function isAudio(filename) { return AUDIO_EXTS.includes(getExt(filename)); }
function isTranscript(filename) { return TRANSCRIPT_EXTS.includes(getExt(filename)); }
function formatNumber(n) { return new Intl.NumberFormat('ar').format(n); }

function confidenceColor(c) {
  if (c >= 93) return 'var(--green)';
  if (c >= 88) return 'var(--amber)';
  return 'var(--red)';
}

function confidenceBadge(c) {
  if (c >= 93) return 'badge-green';
  if (c >= 88) return 'badge-amber';
  return 'badge-red';
}

let _speakersCache = null;
let _speakersCacheTime = 0;
const CACHE_TTL_MS = 30000;

async function getSpeakersMap() {
  const now = Date.now();
  if (_speakersCache && (now - _speakersCacheTime) < CACHE_TTL_MS) return _speakersCache;
  try {
    const speakers = await api.speakers();
    _speakersCache = {};
    speakers.forEach(s => { _speakersCache[s.name] = s; });
    _speakersCacheTime = now;
  } catch (e) { _speakersCache = {}; }
  return _speakersCache;
}

async function speakerColorClass(speakerName) {
  const map = await getSpeakersMap();
  return map[speakerName]?.color || 'gray';
}

function speakerColorClassSync(speakerName, speakersList = []) {
  const sp = speakersList.find(s => s.name === speakerName);
  return sp ? sp.color : 'gray';
}

const api = {
  async health() { return await fetchAPI('/health'); },
  async info() { return await fetchAPI('/info'); },

  async stats() {
    try {
      const report = await fetchAPI('/reports/summary');
      return {
        total_calls: report.total_calls,
        total_speakers: report.total_speakers,
        total_keywords: report.total_kg_nodes,
        avg_accuracy: 92,
        watchlist_alerts: report.watchlist_alerts,
      };
    } catch (e) {
      return { total_calls: 0, total_speakers: 0, total_keywords: 0, avg_accuracy: 0 };
    }
  },

  async calls(params = {}) {
    let calls = await fetchAPI('/calls');
    const adapted = await Promise.all(calls.map(async (c) => {
      let speakers = [];
      try {
        const details = await fetchAPI(`/calls/${c.call_id}`);
        speakers = [...new Set((details.segments || []).map(s => s.speaker_name))];
      } catch (e) { /* ignore */ }
      return adaptCall({ ...c, speakers });
    }));
    let list = adapted;
    if (params.filter === 'flagged') list = list.filter(c => c.flags > 0);
    else if (params.filter === 'today') {
      const today = new Date().toISOString().split('T')[0];
      list = list.filter(c => c.date === today);
    }
    else if (params.filter === 'high-conf') list = list.filter(c => c.confidence >= 93);
    if (params.search) {
      const s = params.search;
      list = list.filter(c => (c.title || '').includes(s) || (c.id || '').includes(s) || (c.topic || '').includes(s));
    }
    list.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    if (params.limit) list = list.slice(0, parseInt(params.limit));
    return list;
  },

  async call(id) {
    const [details, entities, watchlist, events] = await Promise.all([
      fetchAPI(`/calls/${id}`),
      fetchAPI(`/calls/${id}/entities`).catch(() => []),
      fetchAPI(`/calls/${id}/watchlist`).catch(() => []),
      fetchAPI(`/calls/${id}/events`).catch(() => []),
    ]);
    const adaptedCall = adaptCall({
      ...details,
      speakers: [...new Set((details.segments || []).map(s => s.speaker_name))],
    });
    return {
      ...adaptedCall,
      transcript_lines: adaptTranscriptLines(details.segments || []),
      entities: [...adaptEntities(entities, id), ...adaptWatchlistMatches(watchlist, id)],
      events,
    };
  },

  async relatedCalls(id) {
    const target = await this.call(id).catch(() => null);
    if (!target) return [];
    const allCalls = await this.calls();
    const scored = allCalls.filter(c => c.id !== id).map(c => {
      const spkOverlap = c.speakers.filter(s => target.speakers.includes(s)).length;
      const kwOverlap = (c.keywords || []).filter(k => (target.keywords || []).includes(k)).length;
      return { call: c, score: spkOverlap * 2 + kwOverlap };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    return scored.slice(0, 4).map(x => x.call);
  },

  async speakers(params = {}) {
    const apiSpeakers = await fetchAPI('/speakers');
    let list = apiSpeakers.map(adaptSpeaker);
    if (params.filter && params.filter !== 'all') list = list.filter(s => s.voiceprint_status === params.filter);
    if (params.search) {
      const s = params.search;
      list = list.filter(sp => sp.name.includes(s) || sp.id.includes(s));
    }
    return list;
  },

  async speaker(id) {
    const s = await fetchAPI(`/speakers/${id}`);
    return adaptSpeaker(s);
  },

  async speakerCalls(id) {
    const speaker = await this.speaker(id).catch(() => null);
    if (!speaker) return [];
    const allCalls = await this.calls();
    return allCalls.filter(c => c.speakers.includes(speaker.name));
  },

  async codedTerms() {
    const allCalls = await fetchAPI('/calls');
    const termMap = {};
    for (const c of allCalls) {
      try {
        const matches = await fetchAPI(`/calls/${c.call_id}/watchlist`);
        for (const m of matches) {
          if (!termMap[m.term]) {
            termMap[m.term] = { term: m.term, occurrences: 0, first_seen: c.created_at, last_seen: c.created_at, risk: 'medium', call_ids: [] };
          }
          termMap[m.term].occurrences++;
          if (!termMap[m.term].call_ids.includes(c.call_id)) termMap[m.term].call_ids.push(c.call_id);
        }
      } catch (e) { /* skip */ }
    }
    Object.values(termMap).forEach(t => {
      if (t.occurrences >= 5) t.risk = 'high';
      else if (t.occurrences >= 2) t.risk = 'medium';
      else t.risk = 'low';
    });
    return Object.values(termMap).sort((a, b) => b.occurrences - a.occurrences);
  },

  async reports(params = {}) {
    const summary = await fetchAPI('/reports/summary').catch(() => null);
    if (!summary) return [];
    const today = new Date().toISOString().split('T')[0];
    const reports = [
      { id: 'R-001', title: 'ملخص شامل', report_type: 'يومي', date: today, size: '—', icon: 'calendar',
        summary: `${summary.total_calls} مكالمة · ${summary.total_entities} كيان · ${summary.watchlist_alerts} تنبيه` },
      { id: 'R-002', title: 'تحليل شبكة المتحدثين', report_type: 'شبكة', date: today, size: '—', icon: 'network',
        summary: `${summary.total_kg_nodes} عقدة · ${summary.total_kg_edges} علاقة` },
      { id: 'R-003', title: 'كشف الكلمات المشفّرة', report_type: 'كلمات', date: today, size: '—', icon: 'alert',
        summary: `${summary.watchlist_alerts} تطابق watchlist` },
      { id: 'R-004', title: 'تقرير البصمات الصوتية', report_type: 'صوتي', date: today, size: '—', icon: 'voice',
        summary: `${summary.total_speakers} متحدث معروف` },
    ];
    let list = reports;
    if (params.filter && params.filter !== 'all') list = list.filter(r => r.report_type === params.filter);
    if (params.search) list = list.filter(r => r.title.includes(params.search) || r.report_type.includes(params.search));
    return list;
  },

  async report(id) {
    const reports = await this.reports();
    const r = reports.find(x => x.id === id);
    if (!r) throw new Error('Report not found');
    return r;
  },

  async graph() {
    const apiGraph = await fetchAPI('/graph');
    return adaptGraph(apiGraph);
  },

  async supportedFormats() {
    return { audio: AUDIO_EXTS, transcript: TRANSCRIPT_EXTS };
  },

  async listUploads() {
    const jobs = await fetchAPI('/jobs').catch(() => []);
    return jobs.map(j => ({
      id: j.job_id, call_id: j.call_id, original_name: j.call_id,
      kind: 'audio', processing_status: j.status, uploaded_at: j.started_at,
      progress: j.progress, stage: j.stage,
    }));
  },

  async uploadFile(file, { title, createCall = true, onProgress } = {}) {
    const formData = new FormData();
    formData.append('file', file);
    if (onProgress) onProgress(10);
    const result = await fetch(`${API_BASE_URL}/uploads`, { method: 'POST', body: formData });
    if (onProgress) onProgress(60);
    if (!result.ok) {
      const err = await result.json().catch(() => ({ detail: result.statusText }));
      throw new Error(err.detail || 'فشل الرفع');
    }
    const data = await result.json();
    if (onProgress) onProgress(80);
    let attempts = 0;
    while (attempts < 30) {
      await new Promise(r => setTimeout(r, 1000));
      attempts++;
      try {
        const jobs = await fetchAPI('/jobs');
        const ourJob = jobs.find(j => j.call_id === data.call_id);
        if (ourJob && (ourJob.status === 'completed' || ourJob.status === 'failed')) {
          if (onProgress) onProgress(100);
          break;
        }
      } catch (e) { /* keep polling */ }
    }
    if (onProgress) onProgress(100);
    let callDetails = null;
    let transcript_preview = null;
    try {
      const call = await this.call(data.call_id);
      callDetails = call;
      transcript_preview = (call.transcript_lines || []).slice(0, 4).map(l => ({
        speaker: l.speaker_name, time: l.time_stamp, text: (l.text || '').substring(0, 80),
      }));
    } catch (e) { /* call not ready */ }
    return {
      success: true,
      attachment: {
        id: data.call_id, call_id: data.call_id,
        kind: isAudio(file.name) ? 'audio' : 'transcript',
        original_name: file.name, stored_name: file.name,
        mime_type: file.type || '', extension: getExt(file.name),
        size_bytes: data.size_bytes, processing_status: 'done',
        analysis_notes: data.message, uploaded_at: new Date().toISOString(),
      },
      call_id: data.call_id, transcript_preview,
      message: callDetails
        ? `تمت معالجة الملف — ${callDetails.transcript_lines.length} سطر، ${callDetails.entities.length} كيان`
        : data.message,
    };
  },

  async deleteUpload(id) {
    console.warn('[API] الحذف غير مدعوم');
    return { success: false, message: 'الحذف غير مدعوم' };
  },

  async submitReview(callId, entityId, reviewData) {
    return await fetchAPI(`/calls/${callId}/reviews/${encodeURIComponent(entityId)}`, {
      method: 'POST', body: JSON.stringify(reviewData),
    });
  },

  async listReviews(callId) {
    return await fetchAPI(`/calls/${callId}/reviews`);
  },

  async pendingReviews(limit = 50) {
    return await fetchAPI(`/reviews/pending?limit=${limit}`);
  },
};

function buildTopbar(activeKey) {
  const items = [
    { key: 'index', label: 'الرئيسية', url: 'index.html' },
    { key: 'calls', label: 'المكالمات', url: 'calls.html' },
    { key: 'graph', label: 'شبكة المعرفة', url: 'graph.html' },
    { key: 'speakers', label: 'المتحدثون', url: 'speakers.html' },
    { key: 'reviews', label: 'المراجعة', url: 'reviews.html' },
    { key: 'uploads', label: 'الرفع', url: 'uploads.html' },
    { key: 'reports', label: 'التقارير', url: 'reports.html' },
  ];
  const nav = items.map(it => {
    const active = it.key === activeKey ? ' class="active"' : '';
    return `<a href="${it.url}"${active}>${it.label}</a>`;
  }).join('');
  return `
    <header class="topbar">
      <a href="index.html" class="brand">
        <div class="brand-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 12h2l2-7 4 14 3-10 2 5h5"/>
          </svg>
        </div>
        <div class="brand-text">
          <h1>Call Intelligence Engine</h1>
          <p>LIVE · CONNECTED TO API</p>
        </div>
      </a>
      <nav class="topbar-nav">${nav}</nav>
      <div class="topbar-actions">
        <div class="status-pill" id="status-pill">
          <span class="pulse-dot"></span>
          <span id="status-text">جارٍ الاتصال...</span>
        </div>
      </div>
    </header>
  `;
}

function buildBreadcrumb(items) {
  const parts = items.map((it, i) => {
    const isLast = i === items.length - 1;
    if (isLast) return `<span class="current">${it.label}</span>`;
    return `<a href="${it.url}">${it.label}</a><span class="sep">/</span>`;
  }).join('');
  return `<div class="breadcrumb">${parts}</div>`;
}

async function mountTopbar(activeKey) {
  document.body.insertAdjacentHTML('afterbegin', buildTopbar(activeKey));
  const pill = document.getElementById('status-pill');
  const txt = document.getElementById('status-text');
  try {
    await api.health();
    if (txt) txt.textContent = 'LIVE';
    if (pill) {
      pill.style.background = 'rgba(46, 204, 113, 0.08)';
      pill.style.borderColor = 'rgba(46, 204, 113, 0.3)';
      pill.style.color = 'var(--green)';
      const dot = pill.querySelector('.pulse-dot');
      if (dot) dot.style.background = 'var(--green)';
    }
  } catch (e) {
    if (txt) txt.textContent = 'OFFLINE';
    if (pill) {
      pill.style.background = 'rgba(231, 76, 60, 0.08)';
      pill.style.borderColor = 'rgba(231, 76, 60, 0.3)';
      pill.style.color = 'var(--red)';
      const dot = pill.querySelector('.pulse-dot');
      if (dot) dot.style.background = 'var(--red)';
    }
  }
}

function showApiError(msg) {
  console.error('[API Error]', msg);
  const existing = document.getElementById('api-error-toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.id = 'api-error-toast';
  toast.style.cssText = `
    position: fixed; top: 80px; left: 50%; transform: translateX(-50%);
    background: rgba(231, 76, 60, 0.95); color: white;
    padding: 12px 20px; border-radius: 8px; z-index: 9999;
    font-size: 13px; box-shadow: 0 4px 12px rgba(0,0,0,0.2);
    max-width: 90%; text-align: center;
  `;
  toast.textContent = `⚠ ${msg}`;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 5000);
}

function initTooltips() {
  let tooltip = document.getElementById('tooltip');
  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.id = 'tooltip';
    tooltip.className = 'tooltip';
    document.body.appendChild(tooltip);
  }
  document.querySelectorAll('[data-tip]').forEach(el => {
    if (el._tipBound) return;
    el._tipBound = true;
    el.addEventListener('mouseenter', () => {
      tooltip.textContent = el.getAttribute('data-tip');
      tooltip.classList.add('visible');
    });
    el.addEventListener('mousemove', (e) => {
      tooltip.style.left = (e.pageX + 12) + 'px';
      tooltip.style.top = (e.pageY - 34) + 'px';
    });
    el.addEventListener('mouseleave', () => tooltip.classList.remove('visible'));
  });
}

function buildWaveform(containerId, barsCount = 80) {
  const wf = document.getElementById(containerId);
  if (!wf) return;
  wf.innerHTML = '';
  for (let i = 0; i < barsCount; i++) {
    const bar = document.createElement('div');
    bar.className = 'wave-bar' + (i < 25 ? ' active' : '');
    const h = 15 + Math.abs(Math.sin(i * 0.4) + Math.cos(i * 0.7)) * 15 + Math.random() * 8;
    bar.style.height = h + 'px';
    wf.appendChild(bar);
  }
  let progress = 25;
  setInterval(() => {
    const bars = wf.querySelectorAll('.wave-bar');
    bars.forEach((bar, i) => {
      if (i < progress) bar.classList.add('active');
      else bar.classList.remove('active');
    });
    progress = (progress + 1) % barsCount;
  }, 200);
}

function showLoading(containerEl, message = 'جارٍ التحميل...') {
  if (typeof containerEl === 'string') containerEl = document.getElementById(containerEl);
  if (!containerEl) return;
  containerEl.innerHTML = `
    <div style="padding: 40px 20px; text-align: center; color: var(--text-3);">
      <div style="width: 32px; height: 32px; margin: 0 auto 14px; border: 2px solid var(--border); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite;"></div>
      <div style="font-size: 13px;">${message}</div>
    </div>
    <style>@keyframes spin { to { transform: rotate(360deg); } }</style>
  `;
}

function showEmpty(containerEl, message = 'لا توجد بيانات حالياً', actionHtml = '') {
  if (typeof containerEl === 'string') containerEl = document.getElementById(containerEl);
  if (!containerEl) return;
  containerEl.innerHTML = `
    <div style="padding: 60px 20px; text-align: center; color: var(--text-3);">
      <div style="font-size: 48px; margin-bottom: 16px; opacity: 0.4;">∅</div>
      <div style="font-size: 14px; margin-bottom: 16px;">${message}</div>
      ${actionHtml}
    </div>
  `;
}

function getQueryParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

window.resetDemoData = function() {
  alert('في الإصدار المتصل بـ API، البيانات تأتي من الخادم.');
};
